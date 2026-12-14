<?php
// Single entry point of the API. The site root (DocumentRoot) is this `public/` folder: `server/`, `sql/`,
// `tools/` and `config.php` stay out of reach of the web.

declare(strict_types=1);

require __DIR__ . '/../server/bootstrap.php';

use Piston\Api;
use Piston\Database;
use Piston\Config;
use Piston\ApiError;
use Piston\Response;
use Piston\Request;

ini_set('display_errors', '0');

try {
    $config = Config::load(getenv('PISTON_CONFIG') ?: __DIR__ . '/../config.php');
    $request = Request::fromGlobals($config);
    $api = new Api(Database::open($config->get('base')), $config);
    $api->handle($request)->send();
} catch (ApiError $e) {
    (new Response($e->status, ['erreur' => $e->key]))->send();
} catch (\Throwable $e) {
    error_log(sprintf('piston-web : %s au démarrage (%s:%d)', $e::class, $e->getFile(), $e->getLine()));
    (new Response(503, ['erreur' => 'indisponible']))->send();
}
