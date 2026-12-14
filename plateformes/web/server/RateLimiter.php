<?php

declare(strict_types=1);

namespace Piston;

use PDO;

/**
 * Fixed-window rate limit. The subject (IP address, username, account) is never stored in plain text: only an
 * HMAC with the installation secret, erased after one day.
 */
final class RateLimiter
{
    public function __construct(private readonly PDO $pdo, private readonly Config $config)
    {
    }

    /** Counts an attempt; throws 429 beyond the limit of `limites.<action>`: [count, seconds]. */
    public function hit(string $action, string $subject): void
    {
        $limit = ((array) $this->config->get('limites'))[$action] ?? null;
        if (!is_array($limit) || count($limit) !== 2) {
            throw new \LogicException("Limite inconnue : $action");
        }
        [$max, $seconds] = array_map('intval', $limit);
        $key = hash_hmac('sha256', $action . '|' . $subject, (string) $this->config->get('secret'));
        $windowSeconds = intdiv(time(), $seconds) * $seconds;
        try {
            $this->pdo->prepare('INSERT INTO limites (cle, fenetre, nombre) VALUES (?, ?, 1)')->execute([$key, $windowSeconds]);
            return;
        } catch (\PDOException $e) {
            if (!Database::isDuplicate($e)) {
                throw $e;
            }
        }
        $this->pdo->prepare('UPDATE limites SET nombre = nombre + 1 WHERE cle = ? AND fenetre = ?')->execute([$key, $windowSeconds]);
        $q = $this->pdo->prepare('SELECT nombre FROM limites WHERE cle = ? AND fenetre = ?');
        $q->execute([$key, $windowSeconds]);
        if ((int) $q->fetchColumn() > $max) {
            throw new ApiError(429, 'trop_de_requetes', ['reessayer_dans' => $windowSeconds + $seconds - time()]);
        }
    }

    /**
     * What an address counts as: itself in IPv4; its /64 network in IPv6, where one person holds billions of
     * addresses.
     */
    public static function network(string $ip): string
    {
        if (!filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV6)) {
            return $ip;
        }
        $bytes = (string) inet_pton($ip);
        if (str_starts_with($bytes, str_repeat("\0", 10) . "\xff\xff")) {
            return (string) inet_ntop(substr($bytes, 12));
        }
        return inet_ntop(substr($bytes, 0, 8) . str_repeat("\0", 8)) . '/64';
    }

    public function purge(): int
    {
        $q = $this->pdo->prepare('DELETE FROM limites WHERE fenetre < ?');
        $q->execute([time() - 86_400]);
        return $q->rowCount();
    }
}
