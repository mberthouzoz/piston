<?php

declare(strict_types=1);

namespace Piston;

use PDO;

/**
 * An account's vault: a single block encrypted in the browser, with a version number. A write says which version
 * it is based on; if another device wrote in the meantime, it is rejected (409) and the browser reads again,
 * merges and retries.
 */
final class Vault
{
    public function __construct(private readonly PDO $pdo)
    {
    }

    /** @return array{version: int, contenu: string} */
    public function read(int $accountId): array
    {
        $q = $this->pdo->prepare('SELECT version, contenu FROM coffres WHERE compte_id = ?');
        $q->execute([$accountId]);
        $c = $q->fetch();
        if (!$c) {
            throw new ApiError(404, 'coffre_introuvable');
        }
        return ['version' => (int) $c['version'], 'contenu' => (string) $c['contenu']];
    }

    /** @return int the new version */
    public function write(int $accountId, int $expectedVersion, string $content): int
    {
        $q = $this->pdo->prepare('UPDATE coffres SET contenu = ?, version = version + 1 WHERE compte_id = ? AND version = ?');
        $q->execute([$content, $accountId, $expectedVersion]);
        if ($q->rowCount() !== 1) {
            throw new ApiError(409, 'version_depassee', ['version' => $this->read($accountId)['version']]);
        }
        return $expectedVersion + 1;
    }
}
