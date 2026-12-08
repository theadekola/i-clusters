# Reviewed source helper. Never downloads or runs another program.
# Obtain the certificate and expected SHA-256 through independently trusted channels.
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$CertificatePath,
    [Parameter(Mandatory=$true)][string]$ExpectedFingerprint,
    [ValidateSet('Install','Remove','Inspect')][string]$Action='Install',
    [ValidateSet('LocalMachine','CurrentUser')][string]$Scope='LocalMachine'
)
$ErrorActionPreference='Stop'
$expected=($ExpectedFingerprint -replace '[:\s]','').ToUpperInvariant()
if($expected -notmatch '^[0-9A-F]{64}$'){throw 'Provide an independently verified SHA-256 fingerprint.'}
$file=Get-Item -LiteralPath $CertificatePath
if($file.PSIsContainer -or $file.Length -gt 16384){throw 'Expected one public root certificate file.'}
$bytes=[System.IO.File]::ReadAllBytes($file.FullName)
$text=[System.Text.Encoding]::ASCII.GetString($bytes)
if($text -match '-----BEGIN'){
    if($text -notmatch '\A-----BEGIN CERTIFICATE-----\s+([A-Za-z0-9+/=\r\n]+)\s+-----END CERTIFICATE-----\s*\z'){throw 'Expected a single public PEM certificate.'}
    $bytes=[Convert]::FromBase64String(($Matches[1] -replace '\s',''))
}
if([System.Security.Cryptography.X509Certificates.X509Certificate2]::GetCertContentType([byte[]]$bytes) -ne [System.Security.Cryptography.X509Certificates.X509ContentType]::Cert){throw 'Only a public certificate is allowed; private-key containers are rejected.'}
$cert=[System.Security.Cryptography.X509Certificates.X509Certificate2]::new([byte[]]$bytes)
function Get-Fingerprint($item){
    $sha=[System.Security.Cryptography.SHA256]::Create()
    try {return ([BitConverter]::ToString($sha.ComputeHash($item.RawData))).Replace('-','')} finally {$sha.Dispose()}
}
try{
    if($cert.HasPrivateKey -or [Convert]::ToBase64String($cert.RawData) -cne [Convert]::ToBase64String($bytes)){throw 'Only one public DER or PEM certificate is allowed.'}
    $fingerprint=Get-Fingerprint $cert
    if($fingerprint -cne $expected){throw 'Certificate SHA-256 fingerprint does not match.'}
    $basic=@($cert.Extensions | Where-Object {$_.Oid.Value -eq '2.5.29.19'})
    if($basic.Count -ne 1 -or -not ([System.Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($basic[0],$basic[0].Critical)).CertificateAuthority){throw 'This certificate is not a CA.'}
    if([Convert]::ToBase64String($cert.SubjectName.RawData) -cne [Convert]::ToBase64String($cert.IssuerName.RawData)){throw 'Expected a self-issued root CA.'}
    if($Action -ne 'Remove' -and ($cert.NotBefore -gt (Get-Date) -or $cert.NotAfter -le (Get-Date))){throw 'Certificate is not currently valid.'}
    Write-Host "Subject: $($cert.Subject)"
    Write-Host "SHA-256: $fingerprint"
    Write-Host "Expiry: $($cert.NotAfter)"
    if($Action -eq 'Inspect'){return}
    if($Scope -eq 'LocalMachine'){
        $principal=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
        if(-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'Open PowerShell as Administrator to change Local Computer trust.'}
    }
    Write-Warning "$Action changes the $Scope Trusted Root Certification Authorities store. A trusted root can authenticate other HTTPS sites."
    if((Read-Host "Type $Action to approve this exact fingerprint") -cne $Action){throw 'Cancelled. No trust change was made.'}
    $store=[System.Security.Cryptography.X509Certificates.X509Store]::new('Root',[System.Security.Cryptography.X509Certificates.StoreLocation]$Scope)
    try{
        $store.Open([System.Security.Cryptography.X509Certificates.OpenFlags]::ReadWrite)
        $matchesExact=@($store.Certificates | Where-Object {(Get-Fingerprint $_) -ceq $fingerprint})
        if($Action -eq 'Install' -and $matchesExact.Count -eq 0){$store.Add($cert)}
        if($Action -eq 'Remove'){foreach($item in $matchesExact){$store.Remove($item)}}
        $found=@($store.Certificates | Where-Object {(Get-Fingerprint $_) -ceq $fingerprint}).Count -gt 0
        if($found -ne ($Action -eq 'Install')){throw 'Certificate store verification failed.'}
        Write-Host "Verified store state: $Scope Root, present=$found"
    }finally{$store.Close()}
}finally{$cert.Dispose()}
