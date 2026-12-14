<?php

declare(strict_types=1);

namespace Piston;

use PDO;

/**
 * Sessions: a random token in a cookie, of which the database only keeps the fingerprint. A recovery session
 * (opened with the recovery key) is only used to choose a new password, and not for long.
 */
final class Sessions
{
    public function __construct(private readonly PDO $pdo, private readonly Config $config)
    {
    }

    public function open(int $accountId, bool $recovery = false): string
    {
        $token = Validator::b64url(random_bytes(32));
        $duration = (int) $this->config->get($recovery ? 'session_recuperation_duree' : 'session_duree');
        $this->pdo->prepare('INSERT INTO sessions (empreinte, compte_id, recuperation, expire_le) VALUES (?, ?, ?, ?)')
            ->execute([self::fingerprint($token), $accountId, $recovery ? 1 : 0, time() + $duration]);
        return $token;
    }

    /** @return array{compte_id: int, recuperation: bool}|null */
    public function find(string $token): ?array
    {
        if (!preg_match('/^[A-Za-z0-9_-]{43}$/', $token)) {
            return null;
        }
        $q = $this->pdo->prepare('SELECT compte_id, recuperation FROM sessions WHERE empreinte = ? AND expire_le > ?');
        $q->execute([self::fingerprint($token), time()]);
        $s = $q->fetch();
        return $s ? ['compte_id' => (int) $s['compte_id'], 'recuperation' => (bool) $s['recuperation']] : null;
    }

    public function close(string $token): void
    {
        $this->pdo->prepare('DELETE FROM sessions WHERE empreinte = ?')->execute([self::fingerprint($token)]);
    }

    public function closeAll(int $accountId): void
    {
        $this->pdo->prepare('DELETE FROM sessions WHERE compte_id = ?')->execute([$accountId]);
    }

    public function purge(): int
    {
        $q = $this->pdo->prepare('DELETE FROM sessions WHERE expire_le <= ?');
        $q->execute([time()]);
        return $q->rowCount();
    }

    private static function fingerprint(string $token): string
    {
        return hash('sha256', $token);
    }
}
