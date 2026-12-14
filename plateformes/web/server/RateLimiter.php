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

    public function purge(): int
    {
        $q = $this->pdo->prepare('DELETE FROM limites WHERE fenetre < ?');
        $q->execute([time() - 86_400]);
        return $q->rowCount();
    }
}
