<?php
// Before going live: copies the Nexus design system stylesheet, its fonts and champs.js from the desktop
// application (src/jobsearch/web/static, the single source of truth) to public/nexus/.
//   php plateformes/web/tools/prepare.php
// Locally, Docker mounts that folder directly (docker-compose.yml): nothing to copy.

declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    exit(1);
}
$source = dirname(__DIR__, 3) . '/src/jobsearch/web/static';
$target = dirname(__DIR__) . '/public/nexus';
if (!is_file($source . '/style.css')) {
    fwrite(STDERR, "Introuvable : $source/style.css\n");
    exit(1);
}
@mkdir($target . '/polices', 0755, true);
$files = ['style.css', 'champs.js'];
foreach (glob($source . '/polices/*') ?: [] as $f) {
    $files[] = 'polices/' . basename($f);
}
foreach ($files as $f) {
    copy($source . '/' . $f, $target . '/' . $f) || exit(1);
}
printf("%d fichiers copiés dans public/nexus/\n", count($files));
