<?php

declare(strict_types=1);

namespace Piston;

/** An HTTP request, built from PHP's superglobals or by hand in the tests. */
final class Request
{
    /**
     * @param array<string, string> $headers names in lowercase
     * @param array<string, string> $cookies
     */
    public function __construct(
        public readonly string $method,
        public readonly string $path,
        public readonly array $headers = [],
        public readonly array $cookies = [],
        public readonly string $body = '',
        public readonly string $ip = '',
    ) {
    }

    public static function fromGlobals(Config $config): self
    {
        $headers = [];
        foreach ($_SERVER as $k => $v) {
            if (str_starts_with((string) $k, 'HTTP_')) {
                $headers[strtolower(str_replace('_', '-', substr((string) $k, 5)))] = (string) $v;
            }
        }
        if (isset($_SERVER['CONTENT_TYPE'])) {
            $headers['content-type'] = (string) $_SERVER['CONTENT_TYPE'];
        }
        // The IP address is only used for the rate limit, hashed. Behind a trusted proxy, `ip_depuis_entete`
        // names the header that carries it (e.g. « x-forwarded-for »).
        $ip = (string) ($_SERVER['REMOTE_ADDR'] ?? '');
        $header = $config->get('ip_depuis_entete');
        if (is_string($header) && isset($headers[strtolower($header)])) {
            // The last value is the one the proxy added; those before it are whatever the client wrote.
            $values = explode(',', $headers[strtolower($header)]);
            $ip = trim((string) end($values));
        }
        $max = (int) $config->get('coffre_taille_max') + 65_536;
        $body = (string) file_get_contents('php://input', false, null, 0, $max + 1);
        if (strlen($body) > $max) {
            throw new ApiError(413, 'requete_trop_grande');
        }
        return new self(
            strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET')),
            (string) parse_url((string) ($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH),
            $headers,
            array_map('strval', $_COOKIE),
            $body,
            $ip,
        );
    }

    public function header(string $name): ?string
    {
        return $this->headers[strtolower($name)] ?? null;
    }

    /** @return array<string, mixed> */
    public function json(): array
    {
        if ($this->body === '') {
            return [];
        }
        $d = json_decode($this->body, true, 32);
        if (!is_array($d) || array_is_list($d)) {
            throw new ApiError(400, 'json_invalide');
        }
        return $d;
    }
}
