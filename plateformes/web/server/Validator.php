<?php

declare(strict_types=1);

namespace Piston;

/** What the browser sends, checked before any use. */
final class Validator
{
    public static function b64url(string $bytes): string
    {
        return rtrim(strtr(base64_encode($bytes), '+/', '-_'), '=');
    }

    /** Username: 3 to 64 characters, lowercase, digits, « . », « _ », « - ». */
    public static function username(mixed $v): string
    {
        $v = is_string($v) ? strtolower(trim($v)) : '';
        if (!preg_match('/^[a-z0-9][a-z0-9._-]{2,63}$/', $v)) {
            throw new ApiError(400, 'identifiant_invalide');
        }
        return $v;
    }

    /** A derived key of 32 bytes, in base64url without padding. */
    public static function key(mixed $v, string $field): string
    {
        if (!is_string($v) || !preg_match('/^[A-Za-z0-9_-]{43}$/', $v)) {
            throw new ApiError(400, 'champ_invalide', ['champ' => $field]);
        }
        return $v;
    }

    /** An encrypted key (nonce + ciphertext + tag), opaque to the server. */
    public static function wrappedKey(mixed $v, string $field): string
    {
        if (!is_string($v) || !preg_match('/^[A-Za-z0-9_-]{40,255}$/', $v)) {
            throw new ApiError(400, 'champ_invalide', ['champ' => $field]);
        }
        return $v;
    }

    /** The derivation parameters: a short JSON object with at least `algo` and `sel`. */
    public static function derivationParams(mixed $v): string
    {
        $d = is_array($v) ? $v : null;
        if ($d === null || array_is_list($d) || !is_string($d['algo'] ?? null) || !is_string($d['sel'] ?? null)
            || !preg_match('/^[A-Za-z0-9_-]{22,64}$/', $d['sel'])) {
            throw new ApiError(400, 'champ_invalide', ['champ' => 'derivation']);
        }
        $json = (string) json_encode($d, JSON_UNESCAPED_SLASHES);
        if (strlen($json) > 512) {
            throw new ApiError(400, 'champ_invalide', ['champ' => 'derivation']);
        }
        return $json;
    }

    public static function integer(mixed $v, string $field): int
    {
        if (!is_int($v) || $v < 0) {
            throw new ApiError(400, 'champ_invalide', ['champ' => $field]);
        }
        return $v;
    }
}
