# Turns each enroll-<id>.jpg in PhotoDir (face photos pulled from the device) into the two
# screen-only images the agent console shows on its punch cards:
#   enroll-<id>.ans  block thumbnail (ANSI truecolor half-blocks) - works in any console
#   enroll-<id>.six  Sixel image (real pixels, 256 colours) - used inside Windows Terminal
# Both fill the same Width x rows cell box, so the card layout is identical either way.
# Windows PowerShell 5.1 (System.Drawing). Read-only re the device.
#   -Width    card photo width in console columns (must match AGENT_CARD_WIDTH)
#   -Crop     fraction of the photo width kept around the face, 1 = whole photo
#   -Sharpen  edge sharpening for the block thumbnail after shrinking, 0 = off
#   -Only     device numbers to render, comma separated; empty = every photo
#   -PreviewId  also write preview-<id>.png (old vs new block thumbnail, enlarged) for eyeballing
param([string]$PhotoDir = 'C:\attendance-sync\photos', [int]$Width = 16,
      [double]$Crop = 0.68, [double]$Sharpen = 0.12, [string]$PreviewId = '', [string]$Only = '')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Text;

public static class SixelEncoder {
    // Sixel with its own palette (median cut, up to maxColors), 1:1 pixel aspect.
    public static string Encode(Bitmap bmp, int maxColors) {
        int w = bmp.Width, h = bmp.Height;
        int[] px = new int[w * h];
        for (int y = 0; y < h; y++)
            for (int x = 0; x < w; x++) {
                Color c = bmp.GetPixel(x, y);
                px[y * w + x] = (c.R << 16) | (c.G << 8) | c.B;
            }
        List<int> pal = MedianCut(px, maxColors);
        int n = pal.Count;
        byte[] idx = new byte[px.Length];
        Dictionary<int, int> cache = new Dictionary<int, int>();
        for (int i = 0; i < px.Length; i++) {
            int k;
            if (!cache.TryGetValue(px[i], out k)) { k = Nearest(pal, px[i]); cache[px[i]] = k; }
            idx[i] = (byte)k;
        }
        StringBuilder sb = new StringBuilder();
        sb.Append("\u001bP0;1;0q\"1;1;").Append(w).Append(';').Append(h);
        for (int i = 0; i < n; i++) {
            int v = pal[i];
            sb.Append('#').Append(i).Append(";2;")
              .Append(Pct(v >> 16)).Append(';').Append(Pct((v >> 8) & 255)).Append(';').Append(Pct(v & 255));
        }
        for (int band = 0; band < h; band += 6) {
            if (band > 0) sb.Append('-');   // no trailing '-': it would push the cursor a band lower
            bool[] used = new bool[n];
            for (int y = band; y < Math.Min(band + 6, h); y++)
                for (int x = 0; x < w; x++) used[idx[y * w + x]] = true;
            bool first = true;
            for (int c = 0; c < n; c++) {
                if (!used[c]) continue;
                if (!first) sb.Append('$');
                first = false;
                sb.Append('#').Append(c);
                char prev = '\0'; int run = 0;
                for (int x = 0; x < w; x++) {
                    int bits = 0;
                    for (int r = 0; r < 6; r++) {
                        int y = band + r;
                        if (y < h && idx[y * w + x] == c) bits |= 1 << r;
                    }
                    char ch = (char)(63 + bits);
                    if (ch == prev) run++;
                    else { Flush(sb, prev, run); prev = ch; run = 1; }
                }
                if (prev != '?') Flush(sb, prev, run);   // trailing empty columns need not be sent
            }
        }
        sb.Append("\u001b\\");
        return sb.ToString();
    }
    static int Pct(int v) { return (v * 100 + 127) / 255; }
    static void Flush(StringBuilder sb, char ch, int run) {
        if (run <= 0) return;
        if (run > 3) sb.Append('!').Append(run).Append(ch); else sb.Append(ch, run);
    }
    static int Nearest(List<int> pal, int v) {
        int r = v >> 16, g = (v >> 8) & 255, b = v & 255, best = 0, bd = int.MaxValue;
        for (int i = 0; i < pal.Count; i++) {
            int p = pal[i], dr = (p >> 16) - r, dg = ((p >> 8) & 255) - g, db = (p & 255) - b;
            int d = 2 * dr * dr + 4 * dg * dg + 3 * db * db;
            if (d < bd) { bd = d; best = i; }
        }
        return best;
    }
    // Median cut over the distinct colours, weighted by how often each appears.
    static List<int> MedianCut(int[] px, int max) {
        Dictionary<int, int> hist = new Dictionary<int, int>();
        foreach (int v in px) { int c; hist.TryGetValue(v, out c); hist[v] = c + 1; }
        List<List<KeyValuePair<int, int>>> boxes = new List<List<KeyValuePair<int, int>>>();
        boxes.Add(new List<KeyValuePair<int, int>>(hist));
        while (boxes.Count < max) {
            int pick = -1; long bestScore = 0; int pickCh = 0;
            for (int i = 0; i < boxes.Count; i++) {
                if (boxes[i].Count < 2) continue;
                int ch; int range = Range(boxes[i], out ch);
                long weight = 0; foreach (var kv in boxes[i]) weight += kv.Value;
                long score = (long)range * weight;
                if (score > bestScore) { bestScore = score; pick = i; pickCh = ch; }
            }
            if (pick < 0) break;
            List<KeyValuePair<int, int>> box = boxes[pick];
            int shift = pickCh;
            box.Sort((a, b) => ((a.Key >> shift) & 255).CompareTo((b.Key >> shift) & 255));
            long total = 0; foreach (var kv in box) total += kv.Value;
            long acc = 0; int cut = 1;
            for (int i = 0; i < box.Count - 1; i++) { acc += box[i].Value; if (acc * 2 >= total) { cut = i + 1; break; } cut = i + 1; }
            boxes[pick] = box.GetRange(0, cut);
            boxes.Add(box.GetRange(cut, box.Count - cut));
        }
        List<int> pal = new List<int>();
        foreach (var box in boxes) {
            long r = 0, g = 0, b = 0, t = 0;
            foreach (var kv in box) { r += (long)(kv.Key >> 16) * kv.Value; g += (long)((kv.Key >> 8) & 255) * kv.Value; b += (long)(kv.Key & 255) * kv.Value; t += kv.Value; }
            pal.Add((int)(((r / t) << 16) | ((g / t) << 8) | (b / t)));
        }
        return pal;
    }
    // Widest channel of a box; out = its bit shift (16 R, 8 G, 0 B).
    static int Range(List<KeyValuePair<int, int>> box, out int shift) {
        int best = -1; shift = 16;
        foreach (int s in new int[] { 16, 8, 0 }) {
            int lo = 255, hi = 0;
            foreach (var kv in box) { int v = (kv.Key >> s) & 255; if (v < lo) lo = v; if (v > hi) hi = v; }
            if (hi - lo > best) { best = hi - lo; shift = s; }
        }
        return best;
    }
}
'@
$ESC = [char]27; $UP = [char]0x2580  # upper half block
$enc = New-Object System.Text.UTF8Encoding($false)

function Shrink([System.Drawing.Bitmap]$src, [int]$w, [int]$h, [double]$crop, [double]$k) {
  # Keep $crop of the width around the face, in the target's shape; the face sits a little above centre.
  $cw = $src.Width * $crop; $ch = $cw * $h / $w
  if ($ch -gt $src.Height) { $ch = $src.Height; $cw = $ch * $w / $h }
  $cx = ($src.Width - $cw) / 2; $cy = ($src.Height - $ch) * 0.3
  $small = New-Object System.Drawing.Bitmap($w, $h)
  $g = [System.Drawing.Graphics]::FromImage($small)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $attr = New-Object System.Drawing.Imaging.ImageAttributes
  $attr.SetWrapMode([System.Drawing.Drawing2D.WrapMode]::TileFlipXY)  # no dark fringe at the edges
  $g.DrawImage($src, (New-Object System.Drawing.Rectangle(0, 0, $w, $h)), [float]$cx, [float]$cy, [float]$cw, [float]$ch, [System.Drawing.GraphicsUnit]::Pixel, $attr)
  $g.Dispose()
  if ($k -le 0) { return $small }
  # 3x3 sharpen: centre (1+4k), the four neighbours -k.
  $out = New-Object System.Drawing.Bitmap($w, $h)
  for ($y = 0; $y -lt $h; $y++) {
    for ($x = 0; $x -lt $w; $x++) {
      $c = $small.GetPixel($x, $y)
      $n = @($small.GetPixel([Math]::Max(0,$x-1),$y), $small.GetPixel([Math]::Min($w-1,$x+1),$y),
             $small.GetPixel($x,[Math]::Max(0,$y-1)), $small.GetPixel($x,[Math]::Min($h-1,$y+1)))
      $ch3 = foreach ($p in 'R','G','B') {
        $v = (1 + 4*$k) * $c.$p - $k * ($n[0].$p + $n[1].$p + $n[2].$p + $n[3].$p)
        [int][Math]::Max(0, [Math]::Min(255, [Math]::Round($v)))
      }
      $out.SetPixel($x, $y, [System.Drawing.Color]::FromArgb($ch3[0], $ch3[1], $ch3[2]))
    }
  }
  $small.Dispose()
  return $out
}

$made = 0
$onlyIds = @($Only -split '[,\s]+' | Where-Object { $_ })
foreach ($f in Get-ChildItem $PhotoDir -Filter 'enroll-*.jpg') {
  if ($onlyIds.Count -and $onlyIds -notcontains ($f.BaseName -replace '^enroll-', '')) { continue }
  try {
    $src = [System.Drawing.Bitmap]::FromFile($f.FullName)
    # Rows the card gives the photo (the agent uses the same formula for a 240x320 photo).
    $rows = [int][Math]::Round($Width * 320 / (2.0 * 240)); if ($rows -lt 1) { $rows = 1 }
    $px = 2 * $rows
    $small = Shrink $src $Width $px $Crop $Sharpen
    if ($PreviewId -and $f.BaseName -eq "enroll-$PreviewId") {
      # Old (whole photo, no sharpen) left, new right, each pixel drawn as 12x12.
      $old = Shrink $src $Width $px 1.0 0
      $S = 12; $pv = [System.Drawing.Bitmap]::new(($Width*2+2)*$S, $px*$S)
      $g = [System.Drawing.Graphics]::FromImage($pv)
      $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
      $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
      $g.DrawImage($old, 0, 0, $Width*$S, $px*$S); $g.DrawImage($small, ($Width+2)*$S, 0, $Width*$S, $px*$S)
      $g.Dispose(); $old.Dispose()
      $pv.Save((Join-Path $PhotoDir "preview-$PreviewId.png"), [System.Drawing.Imaging.ImageFormat]::Png); $pv.Dispose()
    }
    $sb = New-Object System.Text.StringBuilder
    for ($r = 0; $r -lt $rows; $r++) {
      for ($c = 0; $c -lt $Width; $c++) {
        $t = $small.GetPixel($c, $r*2); $b = $small.GetPixel($c, $r*2+1)
        [void]$sb.Append("$ESC[38;2;$($t.R);$($t.G);$($t.B);48;2;$($b.R);$($b.G);$($b.B)m$UP")
      }
      [void]$sb.Append("$ESC[0m`n")
    }
    $small.Dispose()
    $enc.GetBytes($sb.ToString()) | Set-Content -Path (Join-Path $PhotoDir ($f.BaseName + '.ans')) -Encoding Byte

    # Sixel: Windows Terminal draws Sixel at 10x20 image pixels per cell, so Width x rows cells =
    # (10*Width) x (20*rows) pixels. Height is rounded down to whole 6-pixel sixel bands so the
    # image never spills into the row below the photo.
    $sw = 10 * $Width; $sh = [int][Math]::Floor(20 * $rows / 6) * 6
    $big = Shrink $src $sw $sh $Crop 0
    $six = [SixelEncoder]::Encode($big, 256)
    $big.Dispose()
    [System.IO.File]::WriteAllText((Join-Path $PhotoDir ($f.BaseName + '.six')), $six, [System.Text.Encoding]::ASCII)
    $src.Dispose()
    $made++
  } catch { [Console]::Error.WriteLine("$($f.Name): $($_.Exception.Message)") }
}
"photos rendered (block + sixel): $made"
