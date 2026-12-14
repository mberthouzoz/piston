<?php
// Test helpers: assertions, in-memory SQLite database, hand-built requests. No dependency.

declare(strict_types=1);

require __DIR__ . '/../server/bootstrap.php';

use Piston\Api;
use Piston\Database;
use Piston\Config;
use Piston\Relay;
use Piston\Response;
use Piston\Request;
use Piston\Validator;

final class TestFailure extends \RuntimeException
{
}

function assert_same(mixed $expected, mixed $actual, string $msg = ''): void
{
    if ($expected !== $actual) {
        throw new TestFailure(sprintf("%s\n  attendu : %s\n  obtenu  : %s", $msg, var_export($expected, true), var_export($actual, true)));
    }
}

function assert_true(bool $v, string $msg = ''): void
{
    if (!$v) {
        throw new TestFailure($msg ?: 'condition fausse');
    }
}

/** @param array<string, mixed> $overrides */
function test_config(array $overrides = []): Config
{
    return new Config(array_replace_recursive([
        'base' => ['dsn' => 'sqlite::memory:'],
        'secret' => str_repeat('s', 64),
        'origine' => 'https://piston.test',
        'cookie_securise' => true,
        // Light hashing: the tests need not wait for full-strength Argon2id.
        'hachage' => ['memory_cost' => 1024, 'time_cost' => 1, 'threads' => 1],
    ], $overrides));
}

function test_database(): PDO
{
    $pdo = Database::open(['dsn' => 'sqlite::memory:']);
    Database::install($pdo, __DIR__ . '/../sql/schema.sql');
    return $pdo;
}

final class TestBench
{
    public PDO $pdo;
    public Config $config;
    public Api $api;
    /** @var array<string, string> */
    public array $cookies = [];
    /** @var list<array{0: string, 1: string, 2: ?string, 3: array<string, string>, 4: string}> */
    public array $calls = [];
    /** @var list<array{statut: int, entetes: array<string, string>, corps: string}> */
    public array $relayResponses = [];
    public string $ip = '203.0.113.7';

    /** @param array<string, mixed> $config */
    public function __construct(array $config = [])
    {
        $this->pdo = test_database();
        $this->config = test_config($config);
        $relay = new Relay(
            $this->config,
            function (string $m, string $u, ?string $c, array $e, string $ip): array {
                $this->calls[] = [$m, $u, $c, $e, $ip];
                return array_shift($this->relayResponses) ?? ['statut' => 200, 'entetes' => [], 'corps' => ''];
            },
            static fn (string $h): array => ['198.51.100.10'],
        );
        $this->api = new Api($this->pdo, $this->config, $relay);
    }

    /**
     * @param array<string, mixed>|null $json
     * @param array<string, string> $headers
     */
    public function call(string $method, string $path, ?array $json = null, array $headers = []): Response
    {
        $headers = array_change_key_case($headers + ['x-piston' => '1', 'content-type' => 'application/json']);
        $body = $json === null ? '' : (string) json_encode($json);
        $response = $this->api->handle(new Request($method, $path, $headers, $this->cookies, $body, $this->ip));
        foreach ($response->cookies as $c) {
            [$pair] = explode(';', $c, 2);
            [$name, $value] = explode('=', $pair, 2);
            if ($value === '') {
                unset($this->cookies[$name]);
            } else {
                $this->cookies[$name] = $value;
            }
        }
        return $response;
    }

    /** What the browser would send at sign-up: random keys, opaque to the server. */
    public static function keys(): array
    {
        $b = static fn (int $n): string => Validator::b64url(random_bytes($n));
        return [
            'derivation' => ['algo' => 'PBKDF2-SHA256', 'iterations' => 600000, 'sel' => $b(16)],
            'acces' => $b(32),
            'acces_recup' => $b(32),
            'cle_mdp' => $b(60),
            'cle_recup' => $b(60),
        ];
    }

    /** @return array<string, mixed> the keys of the account created */
    public function create(string $username = 'ami.test'): array
    {
        $keys = self::keys();
        $response = $this->call('POST', '/api/comptes', ['identifiant' => $username] + $keys);
        assert_same(201, $response->status, 'création du compte');
        return $keys;
    }
}

function test_file(string $file): array
{
    return require $file;
}
