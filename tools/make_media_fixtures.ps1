# DuoView: make test videos / audio in test-fixtures\media (not published; .gitignore).
# Requires ffmpeg on PATH.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File tools\make_media_fixtures.ps1
# ASCII only (PowerShell 5.1 fails on UTF-8 without BOM).

$ErrorActionPreference = "Stop"
$root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$out = Join-Path $root "test-fixtures\media"
New-Item -ItemType Directory -Force $out | Out-Null

function Make-Video($name, $seconds, $color, $freq, [string[]]$codec) {
    $path = Join-Path $out $name
    $text = "drawtext=fontfile='C\:/Windows/Fonts/arial.ttf':text='$($name) %{pts\:hms}':fontsize=28:fontcolor=white:x=20:y=20:box=1:boxcolor=black@0.5"
    $args = @("-hide_banner", "-loglevel", "error", "-y",
        "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30:duration=$seconds",
        "-f", "lavfi", "-i", "sine=frequency=$($freq):duration=$seconds",
        "-vf", "hue=h=$color,$text") + $codec + @("-shortest", $path)
    & ffmpeg @args
    if (-not (Test-Path $path)) { throw "failed: $name" }
    Write-Output "wrote $name"
}

function Make-Audio($name, $seconds, $freq, [string[]]$codec) {
    $path = Join-Path $out $name
    $args = @("-hide_banner", "-loglevel", "error", "-y",
        "-f", "lavfi", "-i", "sine=frequency=$($freq):duration=$seconds") + $codec + @($path)
    & ffmpeg @args
    Write-Output "wrote $name"
}

$h264 = @("-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac")
Make-Video "clip01.mp4" 6 0 440 $h264
Make-Video "clip02.mp4" 5 90 550 $h264
Make-Video "clip10.mp4" 4 180 660 $h264
Make-Video "clip03.webm" 5 270 330 @("-c:v", "libvpx-vp9", "-c:a", "libopus")
Make-Video "video-only-ac3.mp4" 4 45 440 @("-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "ac3")
Make-Video "audio-only-mpeg4.mp4" 4 135 440 @("-c:v", "mpeg4", "-c:a", "aac")
Make-Video "broken.avi" 3 0 440 @("-c:v", "mpeg4", "-vtag", "xvid", "-c:a", "libmp3lame")
Make-Video "long.mp4" 40 200 500 $h264
Make-Audio "tone.mp3" 5 880 @("-c:a", "libmp3lame")
Make-Audio "tone.wav" 3 660 @("-c:a", "pcm_s16le")
