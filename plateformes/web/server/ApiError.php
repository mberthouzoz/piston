<?php

declare(strict_types=1);

namespace Piston;

/** An error returned as is to the browser: an HTTP status and a stable code. */
final class ApiError extends \RuntimeException
{
    /** @param array<string, mixed> $details */
    public function __construct(
        public readonly int $status,
        public readonly string $key,
        public readonly array $details = [],
    ) {
        parent::__construct($key);
    }
}
