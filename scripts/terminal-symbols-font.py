#!/usr/bin/env python3
"""Fit the official Symbols Nerd Font Mono to Iosevka Term's half-em cells.

Run with fonttools and brotli installed; output the same outlines as TTF and WOFF2.
The release font has one-em advances, and xterm deliberately doesn't rescale Nerd
Font glyphs. Preserve each icon's aspect ratio and center it in a half-em cell.
"""
import argparse
from pathlib import Path

from fontTools.misc.roundTools import otRound
from fontTools.ttLib import TTFont
from fontTools.ttLib.tables._g_l_y_f import GlyphCoordinates
from fontTools.ttLib.tables.ttProgram import Program


def fit_symbols(source: Path, ttf: Path, woff2: Path) -> None:
    font = TTFont(source)
    em = font['head'].unitsPerEm
    cell = em // 2
    glyphs = font['glyf']
    powerline = {name for code, name in font.getBestCmap().items() if 0xE0B0 <= code <= 0xE0D7}
    for name in font.getGlyphOrder():
        glyph = glyphs[name]
        if glyph.isComposite():
            raise ValueError('Unexpected composite glyph; review the new release before converting')
        if glyph.numberOfContours <= 0:
            font['hmtx'][name] = (cell, 0)
            continue
        if name in powerline:
            # Powerline separators intentionally touch adjacent cells and both row edges.
            scale_x, scale_y = 0.5, 1.25
            offset_x, offset_y = 0, -0.03 * em
        else:
            width = max(1, glyph.xMax - glyph.xMin)
            scale_x = scale_y = min(0.5, cell / width)
            offset_x = cell / 2 - (glyph.xMin + glyph.xMax) / 2 * scale_x
            offset_y = 0.35 * em - (glyph.yMin + glyph.yMax) / 2 * scale_y
        glyph.coordinates = GlyphCoordinates([
            (otRound(x * scale_x + offset_x), otRound(y * scale_y + offset_y))
            for x, y in glyph.coordinates
        ])
        glyph.program = Program()
        glyph.recalcBounds(glyphs)
        font['hmtx'][name] = (cell, glyph.xMin)
    for table in ('cvt ', 'fpgm', 'prep', 'PfEd'):
        if table in font:
            del font[table]
    font['OS/2'].xAvgCharWidth = cell
    # Align separator metrics to the existing terminal face. The primary face
    # still supplies Latin text and determines the terminal's cell measurements.
    font['hhea'].ascent = font['OS/2'].sTypoAscender = otRound(0.965 * em)
    font['hhea'].descent = font['OS/2'].sTypoDescender = -otRound(0.215 * em)
    font['hhea'].lineGap = font['OS/2'].sTypoLineGap = otRound(0.07 * em)
    font['OS/2'].usWinAscent = otRound(1.0 * em)
    font['OS/2'].usWinDescent = otRound(0.3 * em)
    names = {1: 'Kemiri Terminal Symbols', 3: 'Kemiri Terminal Symbols 3.5.1',
             4: 'Kemiri Terminal Symbols', 6: 'KemiriTerminalSymbols'}
    for record in font['name'].names:
        if record.nameID in names:
            record.string = names[record.nameID].encode(record.getEncoding())
    font.recalcTimestamp = False
    font.save(ttf)
    font.flavor = 'woff2'
    font.save(woff2)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('ttf', type=Path)
    parser.add_argument('woff2', type=Path)
    args = parser.parse_args()
    fit_symbols(args.source, args.ttf, args.woff2)
