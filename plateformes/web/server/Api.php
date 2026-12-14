<?php

declare(strict_types=1);

namespace Piston;

use PDO;

/**
 * The JSON API of Piston web (`/api/…`). Every request carries the header `X-Piston: 1`: a form or an image on
 * another site cannot set it, and a script on another site would trigger a CORS check that the server never
 * satisfies. An `Origin` header other than `origine` is rejected. The session cookie is HttpOnly,
 * SameSite=Strict, and prefixed `__Host-` over HTTPS.
 */
final class Api
{
    private Accounts $accounts;
    private Sessions $sessions;
    private Vault $vault;
    private RateLimiter $limiter;
    private Relay $relay;

    public function __construct(private readonly PDO $pdo, private readonly Config $config, ?Relay $relay = null)
    {
        $this->accounts = new Accounts($pdo, $config);
        $this->sessions = new Sessions($pdo, $config);
        $this->vault = new Vault($pdo);
        $this->limiter = new RateLimiter($pdo, $config);
        $this->relay = $relay ?? new Relay($config);
    }

    public function handle(Request $r): Response
    {
        try {
            $this->checkRequest($r);
            if (random_int(1, 100) === 1) {
                $this->sessions->purge();
                $this->limiter->purge();
            }
            return $this->route($r);
        } catch (ApiError $e) {
            return new Response($e->status, ['erreur' => $e->key] + $e->details);
        } catch (\Throwable $e) {
            // The log only receives the type and location of the error, never the request.
            error_log(sprintf('piston-web : %s dans %s:%d', $e::class, $e->getFile(), $e->getLine()));
            return new Response(500, ['erreur' => 'interne']);
        }
    }

    private function checkRequest(Request $r): void
    {
        if (!str_starts_with($r->path, '/api/')) {
            throw new ApiError(404, 'introuvable');
        }
        if ($r->header('x-piston') !== '1') {
            throw new ApiError(403, 'entete_manquante');
        }
        $origin = $r->header('origin');
        // `origine`: one address, or a list (locally: localhost and 127.0.0.1).
        if ($origin !== null && !in_array($origin, array_map('strval', (array) $this->config->get('origine')), true)) {
            throw new ApiError(403, 'origine_refusee');
        }
        if ($r->body !== '' && !str_starts_with((string) $r->header('content-type'), 'application/json')) {
            throw new ApiError(415, 'json_attendu');
        }
    }

    private function route(Request $r): Response
    {
        return match ($r->method . ' ' . rtrim($r->path, '/')) {
            'POST /api/derivation' => $this->derivationParams($r),
            'POST /api/comptes' => $this->createAccount($r),
            'GET /api/exploitant' => $this->operator(),
            'GET /api/session' => $this->sessionState($r),
            'POST /api/session' => $this->signIn($r),
            'POST /api/session/recuperation' => $this->recover($r),
            'DELETE /api/session' => $this->signOut($r),
            'GET /api/compte' => $this->account($r),
            'PUT /api/compte/acces' => $this->changeAccess($r),
            'PUT /api/compte/recuperation' => $this->changeRecovery($r),
            'DELETE /api/compte' => $this->deleteAccount($r),
            'GET /api/coffre' => $this->readVault($r),
            'PUT /api/coffre' => $this->writeVault($r),
            'POST /api/relais' => $this->forward($r),
            default => throw new ApiError(404, 'introuvable'),
        };
    }

    // --- Accounts and sessions -----------------------------------------------------------------

    private function derivationParams(Request $r): Response
    {
        $this->limiter->hit('derivation', RateLimiter::network($r->ip));
        $id = Validator::username($r->json()['identifiant'] ?? null);
        return new Response(200, ['derivation' => json_decode($this->accounts->derivationParams($id), true)]);
    }

    private function createAccount(Request $r): Response
    {
        $this->limiter->hit('creation', RateLimiter::network($r->ip));
        $this->limiter->hit('creation-totale', '*');
        if ($this->accounts->count() >= (int) $this->config->get('comptes_max')) {
            throw new ApiError(503, 'inscriptions_fermees');
        }
        $d = $r->json();
        $id = $this->accounts->create(
            Validator::username($d['identifiant'] ?? null),
            Validator::derivationParams($d['derivation'] ?? null),
            Validator::key($d['acces'] ?? null, 'acces'),
            Validator::key($d['acces_recup'] ?? null, 'acces_recup'),
            Validator::wrappedKey($d['cle_mdp'] ?? null, 'cle_mdp'),
            Validator::wrappedKey($d['cle_recup'] ?? null, 'cle_recup'),
        );
        return $this->withSession(new Response(201, ['version' => 0]), $id, false);
    }

    private function signIn(Request $r): Response
    {
        $d = $r->json();
        $id = Validator::username($d['identifiant'] ?? null);
        $access = Validator::key($d['acces'] ?? null, 'acces');
        $this->hitSignIn('connexion', $id, $r->ip);
        $account = $this->accounts->verify($id, $access);
        if ($account === null) {
            throw new ApiError(401, 'identifiants_incorrects');
        }
        return $this->withSession(new Response(200, ['cle_mdp' => $account['cle_mdp']]), (int) $account['id'], false);
    }

    private function recover(Request $r): Response
    {
        $d = $r->json();
        $id = Validator::username($d['identifiant'] ?? null);
        $access = Validator::key($d['acces_recup'] ?? null, 'acces_recup');
        $this->hitSignIn('recuperation', $id, $r->ip);
        $account = $this->accounts->verify($id, $access, true);
        if ($account === null) {
            throw new ApiError(401, 'identifiants_incorrects');
        }
        return $this->withSession(new Response(200, ['cle_recup' => $account['cle_recup']]), (int) $account['id'], true);
    }

    private function signOut(Request $r): Response
    {
        $token = $r->cookies[$this->cookieName()] ?? '';
        if ($token !== '') {
            $this->sessions->close($token);
        }
        return (new Response(204))->cookie($this->cookieName(), '', 0, (bool) $this->config->get('cookie_securise'));
    }

    /** Is a session open? Always answers 200: the page asks on every load. */
    /** Who operates the installation, for the Terms and Privacy pages (no account data). */
    private function operator(): Response
    {
        $e = (array) $this->config->get('exploitant');
        $text = static fn (string $k): string => mb_substr(trim((string) ($e[$k] ?? '')), 0, 200);
        return new Response(200, ['nom' => $text('nom'), 'contact' => $text('contact'), 'hebergement' => $text('hebergement')]);
    }

    private function sessionState(Request $r): Response
    {
        $s = $this->sessions->find($r->cookies[$this->cookieName()] ?? '');
        $c = $s ? $this->accounts->byId($s['compte_id']) : null;
        if ($s === null || $c === null) {
            return new Response(200, ['ouverte' => false]);
        }
        return new Response(200, ['ouverte' => true, 'identifiant' => $c['identifiant'], 'recuperation' => $s['recuperation']]);
    }

    private function account(Request $r): Response
    {
        $s = $this->session($r, true);
        $c = $this->accounts->byId($s['compte_id']) ?? throw new ApiError(401, 'session_requise');
        return new Response(200, ['identifiant' => $c['identifiant'], 'recuperation' => $s['recuperation']]);
    }

    /** New password: with the old one, or from a recovery session. Closes all sessions. */
    private function changeAccess(Request $r): Response
    {
        $s = $this->session($r, true);
        $d = $r->json();
        if (!$s['recuperation']) {
            $this->requireAccess($s['compte_id'], $d['acces_actuel'] ?? null);
        }
        $this->accounts->changeAccess(
            $s['compte_id'],
            Validator::derivationParams($d['derivation'] ?? null),
            Validator::key($d['acces'] ?? null, 'acces'),
            Validator::wrappedKey($d['cle_mdp'] ?? null, 'cle_mdp'),
        );
        $this->sessions->closeAll($s['compte_id']);
        return $this->withSession(new Response(200, ['ok' => true]), $s['compte_id'], false);
    }

    private function changeRecovery(Request $r): Response
    {
        $s = $this->session($r);
        $d = $r->json();
        $this->requireAccess($s['compte_id'], $d['acces_actuel'] ?? null);
        $this->accounts->changeRecovery(
            $s['compte_id'],
            Validator::key($d['acces_recup'] ?? null, 'acces_recup'),
            Validator::wrappedKey($d['cle_recup'] ?? null, 'cle_recup'),
        );
        return new Response(200, ['ok' => true]);
    }

    /** Right to erasure: everything goes, immediately, after confirmation with the password. */
    private function deleteAccount(Request $r): Response
    {
        $s = $this->session($r);
        $this->requireAccess($s['compte_id'], $r->json()['acces'] ?? null);
        $this->accounts->delete($s['compte_id']);
        return (new Response(204))->cookie($this->cookieName(), '', 0, (bool) $this->config->get('cookie_securise'));
    }

    // --- Vault and relay -----------------------------------------------------------------------

    private function readVault(Request $r): Response
    {
        return new Response(200, $this->vault->read($this->session($r)['compte_id']));
    }

    private function writeVault(Request $r): Response
    {
        $s = $this->session($r);
        $this->limiter->hit('coffre', (string) $s['compte_id']);
        $d = $r->json();
        $content = $d['contenu'] ?? null;
        if (!is_string($content) || !preg_match('/^[A-Za-z0-9_-]*$/', $content)) {
            throw new ApiError(400, 'champ_invalide', ['champ' => 'contenu']);
        }
        if (strlen($content) > (int) $this->config->get('coffre_taille_max')) {
            throw new ApiError(413, 'coffre_trop_grand');
        }
        $version = $this->vault->write($s['compte_id'], Validator::integer($d['version'] ?? null, 'version'), $content);
        return new Response(200, ['version' => $version]);
    }

    private function forward(Request $r): Response
    {
        $s = $this->session($r);
        $this->limiter->hit('relais', (string) $s['compte_id']);
        $d = $r->json();
        $url = $d['url'] ?? null;
        $json = $d['json'] ?? null;
        if (!is_string($url) || strlen($url) > 2048 || ($json !== null && !is_array($json))) {
            throw new ApiError(400, 'champ_invalide', ['champ' => 'url']);
        }
        return new Response(200, $this->relay->run((string) ($d['methode'] ?? 'GET'), $url, $json));
    }

    // --- Helpers -------------------------------------------------------------------------------

    /** @return array{compte_id: int, recuperation: bool} */
    private function session(Request $r, bool $recoveryAllowed = false): array
    {
        $s = $this->sessions->find($r->cookies[$this->cookieName()] ?? '');
        if ($s === null) {
            throw new ApiError(401, 'session_requise');
        }
        if ($s['recuperation'] && !$recoveryAllowed) {
            throw new ApiError(403, 'nouveau_mot_de_passe_requis');
        }
        return $s;
    }

    /**
     * Attempts to get in, counted per network, per username from that network (so that someone else's attempts
     * do not lock a person out) and per username overall (guessing from many networks).
     */
    private function hitSignIn(string $action, string $username, string $ip): void
    {
        $network = RateLimiter::network($ip);
        $this->limiter->hit("$action-ip", $network);
        $this->limiter->hit("$action-id", "$username|$network");
        $this->limiter->hit("$action-id-total", $username);
    }

    private function requireAccess(int $accountId, mixed $access): void
    {
        $this->limiter->hit('confirmation', (string) $accountId);
        if (!$this->accounts->verifyById($accountId, Validator::key($access, 'acces_actuel'))) {
            throw new ApiError(401, 'identifiants_incorrects');
        }
    }

    private function withSession(Response $response, int $accountId, bool $recovery): Response
    {
        $token = $this->sessions->open($accountId, $recovery);
        $duration = (int) $this->config->get($recovery ? 'session_recuperation_duree' : 'session_duree');
        return $response->cookie($this->cookieName(), $token, $duration, (bool) $this->config->get('cookie_securise'));
    }

    public function cookieName(): string
    {
        return $this->config->get('cookie_securise') ? '__Host-piston' : 'piston_session';
    }
}
