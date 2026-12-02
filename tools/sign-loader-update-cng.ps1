param(
  [Parameter(Mandatory = $true)][string]$LegacyPayloadPath,
  [Parameter(Mandatory = $true)][string]$ReleasePayloadPath
)

$ErrorActionPreference = 'Stop'
$signingDirectory = Join-Path $env:LOCALAPPDATA 'LumaTL\signing'
$thumbprintPath = Join-Path $signingDirectory 'launcher-update-cert-thumbprint.txt'
$publicKeyPath = Join-Path $signingDirectory 'launcher-update-public.pem'
$thumbprint = (Get-Content -LiteralPath $thumbprintPath -Raw).Trim()
$certificate = Get-ChildItem -Path Cert:\CurrentUser\My | Where-Object { $_.Thumbprint -eq $thumbprint } | Select-Object -First 1
if (-not $certificate -or -not $certificate.HasPrivateKey) {
  throw 'The configured launcher update certificate is unavailable.'
}

$expectedPublicKey = [System.Security.Cryptography.RSA]::Create()
$expectedPublicKey.ImportFromPem((Get-Content -LiteralPath $publicKeyPath -Raw))
$certificatePublicKey = [System.Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPublicKey($certificate)
if ([Convert]::ToBase64String($expectedPublicKey.ExportSubjectPublicKeyInfo()) -ne [Convert]::ToBase64String($certificatePublicKey.ExportSubjectPublicKeyInfo())) {
  throw 'The certificate public key does not match the launcher update key.'
}

$privateKey = [System.Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPrivateKey($certificate)
if (-not $privateKey) {
  throw 'The launcher update certificate has no usable RSA private key.'
}
$legacyPayload = [System.IO.File]::ReadAllBytes($LegacyPayloadPath)
$releasePayload = [System.IO.File]::ReadAllBytes($ReleasePayloadPath)
$legacySignature = $privateKey.SignData($legacyPayload, [System.Security.Cryptography.HashAlgorithmName]::SHA256, [System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
$releaseSignature = $privateKey.SignData($releasePayload, [System.Security.Cryptography.HashAlgorithmName]::SHA256, [System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
[ordered]@{
  signature = [Convert]::ToBase64String($legacySignature)
  release_signature = [Convert]::ToBase64String($releaseSignature)
} | ConvertTo-Json -Compress | Write-Output
