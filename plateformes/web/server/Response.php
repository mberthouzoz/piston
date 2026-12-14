<?php

declare(strict_types=1);

namespace Piston;

/** A JSON response, with its cookies; `send()` returns it to the browser. */
final class Response
{
    /** @var list<string> */
    public array $cookies = [];

    /** @param array<string, mixed>|null $body */
    public function __construct(public int $status = 200, public ?array $body = null)
    {
    }

    public function cookie(string $name, string $value, int $duration, bool $secure): self
    {
        $this->cookies[] = sprintf(
            '%s=%s; Path=/; Max-Age=%d; HttpOnly; SameSite=Strict%s',
            $name,
            $value,
            $duration,
            $secure ? '; Secure' : '',
        );
        return $this;
    }

    public function send(): void
    {
        http_response_code($this->status);
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
        header('X-Content-Type-Options: nosniff');
        foreach ($this->cookies as $c) {
            header('Set-Cookie: ' . $c, false);
        }
        if ($this->body !== null) {
            echo json_encode($this->body, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
        }
    }
}
