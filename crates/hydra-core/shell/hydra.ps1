$global:__hydraPrompt = $function:prompt
$global:__hydraLast = -1
function global:prompt {
  $ok = $?
  $code = if ($ok) { 0 } elseif ($LASTEXITCODE) { $LASTEXITCODE } else { 1 }
  $e = [char]27; $b = [char]7
  $h = Get-History -Count 1
  $out = ''
  if ($h -and $h.Id -ne $global:__hydraLast) {
    $global:__hydraLast = $h.Id
    $out += "$e]6973;" + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($h.CommandLine)) + "$b"
  }
  $out += "$e]133;D;$code$b$e]133;A$b"
  $out + (& $global:__hydraPrompt)
}
