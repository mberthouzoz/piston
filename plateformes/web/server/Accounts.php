<?php

declare(strict_types=1);

namespace Piston;

use PDO;

/**
 * Accounts: a username and what is needed to check a sign-in, nothing else. The browser never hands over the
 * password: it derives from it (`derivation` parameters) an access key, which the server hashes in turn
 * (`verif`), and a key that never leaves the browser and opens `cle_mdp` (the vault key, encrypted). The
 * recovery key follows the same path (`verif_recup`, `cle_recup`).
 */
final class Accounts
{
    public function __construct(private readonly PDO $pdo, private readonly Config $config)
    {
    }

    /** The derivation parameters of an account; for an unknown username, plausible parameters. */
    public function derivationParams(string $username): string
    {
        $q = $this->pdo->prepare('SELECT derivation FROM comptes WHERE identifiant = ?');
        $q->execute([$username]);
        $d = $q->fetchColumn();
        if (is_string($d)) {
            return $d;
        }
        $salt = substr(hash_hmac('sha256', 'derivation|' . $username, (string) $this->config->get('secret'), true), 0, 16);
        return (string) json_encode($this->config->get('derivation_par_defaut') + ['sel' => Validator::b64url($salt)]);
    }

    /** @return int the internal id of the account created */
    public function create(string $username, string $derivationParams, string $access, string $recoveryAccess, string $passwordKey, string $recoveryKey): int
    {
        $this->pdo->beginTransaction();
        try {
            $q = $this->pdo->prepare('INSERT INTO comptes (identifiant, derivation, verif, verif_recup, cle_mdp, cle_recup, vu_le)
                                      VALUES (?, ?, ?, ?, ?, ?, ?)');
            $q->execute([$username, $derivationParams, $this->hashSecret($access), $this->hashSecret($recoveryAccess), $passwordKey, $recoveryKey, self::today()]);
            $id = (int) $this->pdo->lastInsertId();
            $this->pdo->prepare('INSERT INTO coffres (compte_id, version, contenu) VALUES (?, 0, ?)')->execute([$id, '']);
            $this->pdo->commit();
            return $id;
        } catch (\PDOException $e) {
            $this->pdo->rollBack();
            if (Database::isDuplicate($e)) {
                throw new ApiError(409, 'identifiant_pris');
            }
            throw $e;
        }
    }

    /**
     * The account if the access (or recovery) key is right, otherwise null. An unknown username takes as long as
     * a wrong password: you cannot guess who exists.
     * @return array<string, mixed>|null
     */
    public function verify(string $username, string $key, bool $recovery = false): ?array
    {
        $q = $this->pdo->prepare('SELECT * FROM comptes WHERE identifiant = ?');
        $q->execute([$username]);
        $account = $q->fetch();
        $hashed = $account ? (string) $account[$recovery ? 'verif_recup' : 'verif'] : $this->decoy();
        if (!password_verify($key, $hashed) || !$account) {
            return null;
        }
        $this->touch((int) $account['id']);
        return $account;
    }

    /** @return array<string, mixed>|null */
    public function byId(int $id): ?array
    {
        $q = $this->pdo->prepare('SELECT * FROM comptes WHERE id = ?');
        $q->execute([$id]);
        $c = $q->fetch();
        return $c ?: null;
    }

    public function verifyById(int $id, string $access): bool
    {
        $c = $this->byId($id);
        return $c !== null && password_verify($access, (string) $c['verif']);
    }

    public function changeAccess(int $id, string $derivationParams, string $access, string $passwordKey): void
    {
        $this->pdo->prepare('UPDATE comptes SET derivation = ?, verif = ?, cle_mdp = ? WHERE id = ?')
            ->execute([$derivationParams, $this->hashSecret($access), $passwordKey, $id]);
    }

    public function changeRecovery(int $id, string $recoveryAccess, string $recoveryKey): void
    {
        $this->pdo->prepare('UPDATE comptes SET verif_recup = ?, cle_recup = ? WHERE id = ?')
            ->execute([$this->hashSecret($recoveryAccess), $recoveryKey, $id]);
    }

    /** Deletes the account; the vault and the sessions go with it (cascading foreign keys). */
    public function delete(int $id): void
    {
        $this->pdo->prepare('DELETE FROM coffres WHERE compte_id = ?')->execute([$id]);
        $this->pdo->prepare('DELETE FROM sessions WHERE compte_id = ?')->execute([$id]);
        $this->pdo->prepare('DELETE FROM comptes WHERE id = ?')->execute([$id]);
    }

    /** Only today's date (not the time): enough to delete inactive accounts, no more. */
    public function touch(int $id): void
    {
        $this->pdo->prepare('UPDATE comptes SET vu_le = ? WHERE id = ? AND vu_le <> ?')
            ->execute([self::today(), $id, self::today()]);
    }

    /** @return int the number of accounts deleted */
    public function purgeInactive(?\DateTimeImmutable $now = null): int
    {
        $months = max(1, (int) $this->config->get('inactivite_mois'));
        $limit = ($now ?? new \DateTimeImmutable('now', new \DateTimeZone('UTC')))
            ->modify("-{$months} months")->format('Y-m-d');
        $q = $this->pdo->prepare('SELECT id FROM comptes WHERE vu_le < ?');
        $q->execute([$limit]);
        $ids = $q->fetchAll(PDO::FETCH_COLUMN);
        foreach ($ids as $id) {
            $this->delete((int) $id);
        }
        return count($ids);
    }

    private function hashSecret(string $key): string
    {
        return password_hash($key, PASSWORD_ARGON2ID, (array) $this->config->get('hachage'));
    }

    /**
     * A hash that no key matches, written with the current cost: checking against it takes one Argon2id
     * computation, like a real account. Computing a hash first would take two, and give away unknown usernames.
     */
    private function decoy(): string
    {
        $cost = (array) $this->config->get('hachage');
        $random = static fn (int $n): string => rtrim(base64_encode(random_bytes($n)), '=');
        return sprintf('$argon2id$v=19$m=%d,t=%d,p=%d$%s$%s', $cost['memory_cost'], $cost['time_cost'], $cost['threads'], $random(16), $random(32));
    }

    public function count(): int
    {
        return (int) $this->pdo->query('SELECT COUNT(*) FROM comptes')->fetchColumn();
    }

    private static function today(): string
    {
        return gmdate('Y-m-d');
    }
}
