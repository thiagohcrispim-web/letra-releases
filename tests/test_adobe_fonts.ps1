param([ValidateSet('antes','ativa','depois')][string]$Stage = 'antes')
$ErrorActionPreference = 'Stop'
$results = foreach ($entry in @(
    @{Name='Photoshop';ProgId='Photoshop.Application';Collection='fonts'},
    @{Name='Illustrator';ProgId='Illustrator.Application';Collection='textFonts'},
    @{Name='InDesign';ProgId='InDesign.Application';Collection='fonts'}
)) {
    $timer = [Diagnostics.Stopwatch]::StartNew()
    try {
        $app = New-Object -ComObject $entry.ProgId
        # Leitura dentro do motor do aplicativo evita milhares de chamadas COM.
        if ($entry.Name -eq 'InDesign') {
            $script = '(function(){var f=app.fonts.itemByName("LetraProbe9F32C1\tRegular");return app.version+"|"+(f.isValid && f.status==FontStatus.INSTALLED?f.name:"");})()'
        } elseif ($entry.Name -eq 'Photoshop') {
            $script = '(function(){var name="";for(var i=0;i<app.fonts.length;i++){if(app.fonts[i].name.indexOf("LetraProbe9F32C1")>=0){name=app.fonts[i].name;break;}}return app.version+"|"+name;})()'
        } else {
            $script = '(function(){var name="";try{name=app.'+$entry.Collection+'.getByName("LetraProbe9F32C1-Regular").name;}catch(e){}return app.version+"|"+name;})()'
        }
        if ($entry.Name -eq 'InDesign') { $answer = [string]$app.DoScript($script, 1246973031) }
        else { $answer = [string]$app.DoJavaScript($script) }
        $parts = $answer.Split('|',2)
        $result = [pscustomobject]@{App=$entry.Name;Version=$parts[0];Stage=$Stage;Found=($parts.Count -gt 1 -and $parts[1].Length -gt 0);Matches=if($parts.Count -gt 1){$parts[1]}else{''};Seconds=[math]::Round($timer.Elapsed.TotalSeconds,1);Error=$null}
    } catch {
        $result = [pscustomobject]@{App=$entry.Name;Version=$null;Stage=$Stage;Found=$null;Matches='';Seconds=[math]::Round($timer.Elapsed.TotalSeconds,1);Error=$_.Exception.Message}
    }
    Write-Host ($result | ConvertTo-Json -Compress)
    $result
}
$json = ConvertTo-Json -InputObject @($results) -Depth 4
$destination = Join-Path $PSScriptRoot "adobe-$Stage.json"
[IO.File]::WriteAllText("$destination.tmp", $json, [Text.UTF8Encoding]::new($false))
Move-Item -LiteralPath "$destination.tmp" -Destination $destination -Force

Copy-Item -LiteralPath $destination -Destination (Join-Path $PSScriptRoot ("adobe-{0}-{1}.json" -f $Stage, (Get-Date -Format "yyyyMMdd-HHmmss")))
