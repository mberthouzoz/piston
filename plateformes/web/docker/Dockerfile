# Piston web, to try locally: PHP 8.3 + Apache, like shared hosting.
# Started by ../docker-compose.yml (with MariaDB); not used for going live.
FROM php:8.3-apache

ENV APACHE_DOCUMENT_ROOT=/var/www/piston/public

RUN docker-php-ext-install pdo_mysql \
 && a2enmod rewrite headers \
 && sed -ri 's!/var/www/html!${APACHE_DOCUMENT_ROOT}!g' /etc/apache2/sites-available/*.conf \
 && printf '<Directory /var/www/piston/public>\n    AllowOverride All\n    Require all granted\n</Directory>\nAlias /nexus /var/www/nexus\n<Directory /var/www/nexus>\n    Require all granted\n</Directory>\nServerTokens Prod\nServerSignature Off\n' \
      > /etc/apache2/conf-available/zz-piston.conf \
 && a2enconf zz-piston \
 && printf 'expose_php = Off\ndisplay_errors = Off\nlog_errors = On\n' > /usr/local/etc/php/conf.d/piston.ini

WORKDIR /var/www/piston
COPY . /var/www/piston
COPY docker/config.docker.php /var/www/piston/config.php

# Creates the tables (without erasing anything) as soon as MariaDB answers, then serves the site.
CMD ["sh", "-c", "until php tools/install.php; do echo 'MariaDB pas encore prête…'; sleep 2; done; exec apache2-foreground"]
