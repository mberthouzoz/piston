# End-to-end trial of the Piston web API, against a running server (Docker or hosting).
#   powershell -File plateformes/web/tools/try.ps1
#   powershell -File plateformes/web/tools/try.ps1 -Address https://piston.exemple.ch
# Creates a throwaway account, exercises it, then deletes it. The keys are random (no real encryption:
# that is the browser's job, step 2); the server cannot tell the difference, on purpose.

param(
    [string]$Address = 'http://localhost:8790',
    [switch]$NoRelay
)

$ErrorActionPreference = 'Stop'
$script:Session = New-Object Microsoft.PowerShell.Commands.WebRequestSession
$script:Failures = 0

function Get-Key([int]$Bytes) {
    $buffer = New-Object byte[] $Bytes
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($buffer)
    [Convert]::ToBase64String($buffer).TrimEnd('=').Replace('+', '-').Replace('/', '_')
}

function Invoke-Api([string]$Method, [string]$Path, $Body = $null, [hashtable]$Headers = @{ 'X-Piston' = '1' }) {
    $script:Session.Headers.Clear()   # otherwise the PowerShell session would keep the headers of the previous call
    $params = @{ Uri = "$Address/api$Path"; Method = $Method; Headers = $Headers; WebSession = $script:Session; UseBasicParsing = $true }
    if ($null -ne $Body) {
        $params.Body = [Text.Encoding]::UTF8.GetBytes(($Body | ConvertTo-Json -Depth 8 -Compress))
        $params.ContentType = 'application/json'
    }
    try {
        $result = Invoke-WebRequest @params
        $data = $null
        if ($result.Content) { $data = [Text.Encoding]::UTF8.GetString($result.RawContentStream.ToArray()) | ConvertFrom-Json }
        return [pscustomobject]@{ Statut = [int]$result.StatusCode; Json = $data }
    } catch {
        $response = $_.Exception.Response
        if ($null -eq $response) { throw "Serveur injoignable ($Address) : $($_.Exception.Message)" }
        return [pscustomobject]@{ Statut = [int]$response.StatusCode; Json = $null }
    }
}

function Test-Step([string]$Name, [bool]$Ok, [string]$Detail = '') {
    if ($Ok) { Write-Host "  [ok] $Name" -ForegroundColor Green }
    else { Write-Host "  [ÉCHEC] $Name $Detail" -ForegroundColor Red; $script:Failures++ }
}

$username = 'essai-' + (Get-Random -Maximum 999999)
$keys = @{
    derivation = @{ algo = 'PBKDF2-SHA256'; iterations = 600000; sel = (Get-Key 16) }
    acces = (Get-Key 32); acces_recup = (Get-Key 32); cle_mdp = (Get-Key 60); cle_recup = (Get-Key 60)
}
Write-Host "Piston web — essai de $Address avec le compte jetable « $username »`n"

Write-Host 'Protections'
$page = Invoke-WebRequest -Uri "$Address/" -UseBasicParsing
Test-Step 'en-têtes de sécurité présents (CSP, X-Frame-Options)' ([bool]$page.Headers['Content-Security-Policy'] -and [bool]$page.Headers['X-Frame-Options'])
Test-Step 'sans en-tête X-Piston : refusé (403)' ((Invoke-Api POST '/derivation' @{ identifiant = $username } @{}).Statut -eq 403)
$result = Invoke-Api POST '/derivation' @{ identifiant = $username } @{ 'X-Piston' = '1'; 'Origin' = 'https://evil.example' }
Test-Step 'autre origine : refusée (403)' ($result.Statut -eq 403)
Test-Step 'coffre sans session : refusé (401)' ((Invoke-Api GET '/coffre').Statut -eq 401)
Test-Step 'pseudonyme invalide : refusé (400)' ((Invoke-Api POST '/derivation' @{ identifiant = '<script>' }).Statut -eq 400)

Write-Host 'Compte'
$result = Invoke-Api POST '/comptes' (@{ identifiant = $username } + $keys)
Test-Step 'création (201)' ($result.Statut -eq 201) "statut $($result.Statut)"
$result = Invoke-Api GET '/compte'
Test-Step 'session ouverte, pseudonyme rendu' ($result.Statut -eq 200 -and $result.Json.identifiant -eq $username)
Test-Step 'même pseudonyme : refusé (409)' ((Invoke-Api POST '/comptes' (@{ identifiant = $username } + $keys)).Statut -eq 409)
Test-Step 'déconnexion (204)' ((Invoke-Api DELETE '/session').Statut -eq 204)
Test-Step 'plus de session après déconnexion (401)' ((Invoke-Api GET '/compte').Statut -eq 401)
Test-Step 'mauvais mot de passe : refusé (401)' ((Invoke-Api POST '/session' @{ identifiant = $username; acces = (Get-Key 32) }).Statut -eq 401)
$result = Invoke-Api POST '/session' @{ identifiant = $username; acces = $keys.acces }
Test-Step 'connexion : clé du coffre rendue' ($result.Statut -eq 200 -and $result.Json.cle_mdp -eq $keys.cle_mdp)

Write-Host 'Coffre'
$result = Invoke-Api GET '/coffre'
Test-Step 'vide à la création (version 0)' ($result.Statut -eq 200 -and $result.Json.version -eq 0)
$result = Invoke-Api PUT '/coffre' @{ version = 0; contenu = 'Q29mZnJlQ2hpZmZyZQ' }
Test-Step 'écriture (version 1)' ($result.Statut -eq 200 -and $result.Json.version -eq 1)
Test-Step 'écriture sur version dépassée : refusée (409)' ((Invoke-Api PUT '/coffre' @{ version = 0; contenu = 'YQ' }).Statut -eq 409)
Test-Step 'relecture identique' ((Invoke-Api GET '/coffre').Json.contenu -eq 'Q29mZnJlQ2hpZmZyZQ')

if (-not $NoRelay) {
    Write-Host 'Relais'
    $result = Invoke-Api POST '/relais' @{
        methode = 'POST'
        url = 'https://www.job-room.ch/jobadservice/api/jobAdvertisements/_search?page=0&size=3'
        json = @{ keywords = @('manager'); cantonCodes = @('VD'); onlineSince = 30 }
    }
    $ok = $result.Statut -eq 200 -and $result.Json.statut -eq 200
    Test-Step 'recherche Job-Room relayée' $ok "statut $($result.Statut)"
    if ($ok) {
        Write-Host ("        {0} annonces en tout ; les premières :" -f $result.Json.entetes.'x-total-count')
        foreach ($listing in ($result.Json.corps | ConvertFrom-Json)) {
            Write-Host ('        - ' + $listing.jobAdvertisement.jobContent.jobDescriptions[0].title)
        }
    }
    Test-Step 'site hors liste : refusé (403)' ((Invoke-Api POST '/relais' @{ url = 'https://evil.example/' }).Statut -eq 403)
    Test-Step 'adresse interne : refusée (403)' ((Invoke-Api POST '/relais' @{ url = 'http://169.254.169.254/' }).Statut -eq 403)
}

Write-Host 'Effacement (RGPD)'
Test-Step 'mauvaise confirmation : refusée (401)' ((Invoke-Api DELETE '/compte' @{ acces = (Get-Key 32) }).Statut -eq 401)
Test-Step 'compte effacé (204)' ((Invoke-Api DELETE '/compte' @{ acces = $keys.acces }).Statut -eq 204)
Test-Step 'plus de connexion possible (401)' ((Invoke-Api POST '/session' @{ identifiant = $username; acces = $keys.acces }).Statut -eq 401)

Write-Host ''
if ($script:Failures -eq 0) { Write-Host 'Tout est bon.' -ForegroundColor Green; exit 0 }
Write-Host "$($script:Failures) échec(s)." -ForegroundColor Red; exit 1
