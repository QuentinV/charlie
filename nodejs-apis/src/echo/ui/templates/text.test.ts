import {
    bake,
    cleanText,
    clip,
    escapeHtml,
    isSafeId,
    latin1Safe,
    templateSafe,
} from './text';

describe('template text hygiene', () => {
    it('keeps Latin-1 accents and transliterates the rest', () => {
        expect(latin1Safe('Crème brûlée à l’orange')).toBe("Crème brûlée à l'orange");
        expect(latin1Safe('Œufs – 20 °C')).toBe('Oeufs - 20 °C');
        expect(latin1Safe('1 × 2 ÷ 3 …')).toBe('1 x 2 / 3 ...');
    });

    it('replaces the glyphs the bundled fonts cannot draw', () => {
        expect(latin1Safe('Bœuf 🍲 ①')).toBe('Boeuf ? ?');
        expect(latin1Safe('Café\u00A0noir')).toBe('Café noir');
    });

    it('folds unknown Latin accents instead of dropping the letter', () => {
        expect(latin1Safe('kūmara ñandú')).toBe('kumara ñandú');
    });

    it('collapses whitespace and clips with a plain ellipsis', () => {
        expect(cleanText('  un   deux\n\ttrois  ')).toBe('un deux trois');
        expect(clip('abcdefghij', 6)).toBe('abc...');
        expect(clip('abc', 6)).toBe('abc');
    });

    it('escapes the four characters that mean markup', () => {
        expect(escapeHtml('M&M <fines> "x"')).toBe(
            'M&amp;M &lt;fines&gt; &quot;x&quot;'
        );
    });

    it('disarms the device template syntax', () => {
        expect(templateSafe('garde {{core.time.hhmm}} ici')).toBe(
            'garde { {core.time.hhmm} } ici'
        );
    });

    it('bakes in the order clean -> disarm -> escape', () => {
        expect(bake('  <b>"Œuf"</b> {{x}}  ', 40)).toBe(
            '&lt;b&gt;&quot;Oeuf&quot;&lt;/b&gt; { {x} }'
        );
    });

    it('only accepts ids an action can carry', () => {
        expect(isSafeId('a1b2-c3_d4')).toBe(true);
        expect(isSafeId('bad id')).toBe(false);
        expect(isSafeId('x"y')).toBe(false);
        expect(isSafeId('')).toBe(false);
    });
});