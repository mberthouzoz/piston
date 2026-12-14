<?php
// Runs the server tests: php plateformes/web/tests/run.php Each *Test.php file returns an array « test name »
// => function.

declare(strict_types=1);

require __DIR__ . '/helpers.php';

$passed = 0;
$failures = [];
foreach (glob(__DIR__ . '/*Test.php') ?: [] as $file) {
    foreach (test_file($file) as $name => $test) {
        $label = basename($file, '.php') . ' › ' . $name;
        try {
            $test();
            $passed++;
            echo '.';
        } catch (\Throwable $e) {
            $failures[] = sprintf("✗ %s\n  %s: %s (%s:%d)", $label, $e::class, $e->getMessage(), basename($e->getFile()), $e->getLine());
            echo 'F';
        }
    }
}
echo "\n\n" . implode("\n\n", $failures) . ($failures ? "\n\n" : '');
printf("%d réussi(s), %d échec(s)\n", $passed, count($failures));
exit($failures ? 1 : 0);
