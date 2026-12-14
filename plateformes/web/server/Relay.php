<?php

declare(strict_types=1);

namespace Piston;

/**
 * The relay: reads for the browser a public page or route of a job site, which the browser cannot read itself
 * (CORS). It keeps nothing, forwards no cookie, follows a redirect only to an allowed host, and never reaches a
 * private address. Only the hosts of `relais.hotes` are allowed (« *.exemple.ch »: any subdomain). A POST only
 * goes to the search routes of `relais.post`: a job site also takes applications by POST, and nothing is ever
 * submitted on anyone's behalf.
 */
final class Relay
{
    private const METHODS = ['GET', 'POST'];
    private const ACCEPT = 'application/json, text/html;q=0.9, application/xml;q=0.8, */*;q=0.5';
    private const MAX_REDIRECTS = 3;

    /**
     * @var callable(string, string, ?string, array<string, string>, string): array{statut: int, entetes:
     * array<string, string>, corps: string}
     */
    private $transport;

    /** @var callable(string): list<string> */
    private $resolve;

    public function __construct(private readonly Config $config, ?callable $transport = null, ?callable $resolve = null)
    {
        $this->transport = $transport ?? [$this, 'curlTransport'];
        $this->resolve = $resolve ?? static fn (string $host): array => gethostbynamel($host) ?: [];
    }

    /**
     * @param array<string, mixed>|list<mixed>|null $json
     * @return array{statut: int, entetes: array<string, string>, corps: string}
     */
    public function run(string $method, string $url, array|null $json = null): array
    {
        $method = strtoupper($method);
        if (!in_array($method, self::METHODS, true)) {
            throw new ApiError(400, 'methode_refusee');
        }
        $body = null;
        if ($json !== null) {
            if ($method !== 'POST') {
                throw new ApiError(400, 'corps_refuse');
            }
            $body = (string) json_encode($json, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
            if (strlen($body) > (int) $this->relay('corps_max')) {
                throw new ApiError(413, 'corps_trop_grand');
            }
        }
        for ($i = 0; $i <= self::MAX_REDIRECTS; $i++) {
            $ip = $this->checkAddress($url);
            if ($method === 'POST') {
                $this->checkPost($url);
            }
            $headers = ['Accept' => self::ACCEPT];
            if ($body !== null) {
                $headers['Content-Type'] = 'application/json';
            }
            $r = ($this->transport)($method, $url, $body, $headers, $ip);
            $location = $r['entetes']['location'] ?? null;
            if ($r['statut'] >= 300 && $r['statut'] < 400 && is_string($location) && $location !== '') {
                $url = self::absoluteUrl($url, $location);
                if ($r['statut'] !== 307 && $r['statut'] !== 308) {
                    $method = 'GET';
                    $body = null;
                }
                continue;
            }
            return [
                'statut' => $r['statut'],
                'entetes' => array_intersect_key($r['entetes'], array_flip(['content-type', 'x-total-count'])),
                'corps' => $r['corps'],
            ];
        }
        throw new ApiError(502, 'trop_de_redirections');
    }

    /** Is the address allowed? Returns the public IP to connect to (pinned, against DNS rebinding). */
    public function checkAddress(string $url): string
    {
        $p = parse_url($url);
        $host = strtolower((string) ($p['host'] ?? ''));
        if (($p['scheme'] ?? '') !== 'https' || $host === '' || isset($p['user']) || isset($p['pass'])
            || (isset($p['port']) && $p['port'] !== 443) || !$this->isAllowedHost($host)) {
            throw new ApiError(403, 'adresse_refusee');
        }
        foreach (($this->resolve)($host) as $ip) {
            if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)) {
                return $ip;
            }
        }
        throw new ApiError(502, 'hote_injoignable');
    }

    /** A POST is only relayed to the exact host and path of a search route (`relais.post`). */
    private function checkPost(string $url): void
    {
        $p = parse_url($url);
        $route = strtolower((string) ($p['host'] ?? '')) . ($p['path'] ?? '/');
        if (!in_array($route, (array) $this->relay('post'), true)) {
            throw new ApiError(403, 'adresse_refusee');
        }
    }

    public function isAllowedHost(string $host): bool
    {
        if (filter_var($host, FILTER_VALIDATE_IP) || !preg_match('/^[a-z0-9.-]+$/', $host)) {
            return false;
        }
        foreach ((array) $this->relay('hotes') as $allowed) {
            $allowed = strtolower((string) $allowed);
            if (str_starts_with($allowed, '*.')) {
                $suffix = substr($allowed, 1);
                if (str_ends_with($host, $suffix) && strlen($host) > strlen($suffix)) {
                    return true;
                }
            } elseif ($host === $allowed) {
                return true;
            }
        }
        return false;
    }

    public static function absoluteUrl(string $base, string $location): string
    {
        if (preg_match('#^https?://#i', $location)) {
            return $location;
        }
        $p = parse_url($base);
        $root = 'https://' . ($p['host'] ?? '');
        if (str_starts_with($location, '//')) {
            return 'https:' . $location;
        }
        if (str_starts_with($location, '/')) {
            return $root . $location;
        }
        $directory = rtrim(dirname($p['path'] ?? '/'), '/\\');
        return $root . $directory . '/' . $location;
    }

    /**
     * @param array<string, string> $headers
     * @return array{statut: int, entetes: array<string, string>, corps: string}
     */
    public function curlTransport(string $method, string $url, ?string $body, array $headers, string $ip): array
    {
        $host = (string) parse_url($url, PHP_URL_HOST);
        $max = (int) $this->relay('taille_max');
        $received = '';
        $receivedHeaders = [];
        $c = curl_init($url);
        $lines = ['User-Agent: Piston-web (relais)'];
        foreach ($headers as $k => $v) {
            $lines[] = $k . ': ' . $v;
        }
        curl_setopt_array($c, [
            CURLOPT_CUSTOMREQUEST => $method,
            CURLOPT_HTTPHEADER => $lines,
            CURLOPT_RESOLVE => [$host . ':443:' . $ip],
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
            CURLOPT_TIMEOUT => (int) $this->relay('delai'),
            CURLOPT_CONNECTTIMEOUT => 5,
            CURLOPT_ENCODING => '',
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_HEADERFUNCTION => static function ($_, string $line) use (&$receivedHeaders): int {
                if (str_contains($line, ':')) {
                    [$k, $v] = explode(':', $line, 2);
                    $receivedHeaders[strtolower(trim($k))] = trim($v);
                }
                return strlen($line);
            },
            CURLOPT_WRITEFUNCTION => static function ($_, string $block) use (&$received, $max): int {
                $received .= $block;
                return strlen($received) > $max ? 0 : strlen($block);
            },
        ]);
        if ($body !== null) {
            curl_setopt($c, CURLOPT_POSTFIELDS, $body);
        }
        $ok = curl_exec($c);
        $status = (int) curl_getinfo($c, CURLINFO_RESPONSE_CODE);
        if ($ok === false) {
            throw new ApiError(strlen($received) > $max ? 502 : 504, strlen($received) > $max ? 'reponse_trop_grande' : 'site_injoignable');
        }
        return ['statut' => $status, 'entetes' => $receivedHeaders, 'corps' => $received];
    }

    private function relay(string $key): mixed
    {
        return ((array) $this->config->get('relais'))[$key] ?? null;
    }
}
