/**
 * Copyright (c) 2018 The xterm.js authors. All rights reserved.
 * @license MIT
 */

import jsdom = require('jsdom');
import { assert } from 'chai';
import { SerializeAddon } from './SerializeAddon';
import { Terminal } from 'browser/public/Terminal';
import { SelectionModel } from 'browser/selection/SelectionModel';
import { IBufferService, IOscLinkService } from 'common/services/Services';
import { ThemeService } from 'browser/services/ThemeService';
import { IAttributeData } from 'common/buffer/Types';
import { BgFlags, FgFlags, UnderlineStyle } from 'common/buffer/Constants';
import type { IBufferCell } from '@xterm/xterm';

function sgr(...seq: string[]): string {
  return `\x1b[${seq.join(';')}m`;
}

function writeP(terminal: Terminal, data: string | Uint8Array): Promise<void> {
  return new Promise(r => terminal.write(data, r));
}

class TestSelectionService {
  private _model: SelectionModel;
  private _hasSelection: boolean = false;

  constructor(
    bufferService: IBufferService
  ) {
    this._model = new SelectionModel(bufferService);
  }

  public get model(): SelectionModel { return this._model; }

  public get hasSelection(): boolean { return this._hasSelection; }

  public get selectionStart(): [number, number] | undefined { return this._model.finalSelectionStart; }
  public get selectionEnd(): [number, number] | undefined { return this._model.finalSelectionEnd; }

  public setSelection(col: number, row: number, length: number): void {
    this._model.selectionStart = [col, row];
    this._model.selectionStartLength = length;
    this._hasSelection = true;
  }
}

describe('SerializeAddon', () => {
  let dom: jsdom.JSDOM;
  let window: jsdom.DOMWindow;

  let serializeAddon: SerializeAddon;
  let terminal: Terminal;

  before(() => {
    serializeAddon = new SerializeAddon();
  });

  beforeEach(() => {
    dom = new jsdom.JSDOM('');
    window = dom.window;

    (window as any).HTMLCanvasElement.prototype.getContext = () => ({
      createLinearGradient(): any {
        return null;
      },

      fillRect(): void { },

      getImageData(): any {
        return { data: [0, 0, 0, 0xFF] };
      }
    });

    terminal = new Terminal({ cols: 10, rows: 2, allowProposedApi: true });
    terminal.loadAddon(serializeAddon);

    (terminal as any)._core._themeService = new ThemeService((terminal as any)._core.optionsService);
    (terminal as any)._core._selectionService = new TestSelectionService((terminal as any)._core._bufferService);
  });

  describe('text', () => {
    it('restoring cursor styles', async () => {
      await writeP(terminal, sgr('32') + '> ' + sgr('0'));
      assert.equal(serializeAddon.serialize(), '\u001b[32m> \u001b[0m');
    });

    describe('ISerializeOptions.range', () => {
      it('should serialize the top line', async () => {
        await writeP(terminal, 'hello\r\nworld');
        assert.equal(serializeAddon.serialize({
          range: {
            start: 0,
            end: 0
          }
        }), 'hello');
      });
      it('should serialize multiple lines from the top', async () => {
        await writeP(terminal, 'hello\r\nworld');
        assert.equal(serializeAddon.serialize({
          range: {
            start: 0,
            end: 1
          }
        }), 'hello\r\nworld');
      });
      it('should serialize lines in the middle', async () => {
        await writeP(terminal, 'hello\r\nworld');
        assert.equal(serializeAddon.serialize({
          range: {
            start: 1,
            end: 1
          }
        }), 'world');
      });
    });

    describe('underline styles', () => {
      it('should serialize single underline with style', async () => {
        await writeP(terminal, sgr('4:1') + 'test' + sgr('24'));
        assert.equal(serializeAddon.serialize(), '\u001b[4mtest\u001b[0m');
      });

      it('should serialize double underline', async () => {
        await writeP(terminal, sgr('4:2') + 'test' + sgr('24'));
        assert.equal(serializeAddon.serialize(), '\u001b[4:2mtest\u001b[0m');
      });

      it('should serialize curly underline', async () => {
        await writeP(terminal, sgr('4:3') + 'test' + sgr('24'));
        assert.equal(serializeAddon.serialize(), '\u001b[4:3mtest\u001b[0m');
      });

      it('should serialize dotted underline', async () => {
        await writeP(terminal, sgr('4:4') + 'test' + sgr('24'));
        assert.equal(serializeAddon.serialize(), '\u001b[4:4mtest\u001b[0m');
      });

      it('should serialize dashed underline', async () => {
        await writeP(terminal, sgr('4:5') + 'test' + sgr('24'));
        assert.equal(serializeAddon.serialize(), '\u001b[4:5mtest\u001b[0m');
      });

      it('should serialize underline with RGB color', async () => {
        await writeP(terminal, sgr('4', '58;2;255;128;64') + 'test' + sgr('24'));
        const result = serializeAddon.serialize();
        assert.ok(result.includes('4:1'), result);
        assert.ok(result.includes('58:2::255:128:64'), result);
      });

      it('should serialize underline with palette color', async () => {
        await writeP(terminal, sgr('4', '58;5;46') + 'test' + sgr('24'));
        const result = serializeAddon.serialize();
        assert.ok(result.includes('4:1'), result);
        assert.ok(result.includes('58:5:46'), result);
      });
    });

    describe('scroll region', () => {
      let scrollTerminal: Terminal;
      let scrollAddon: SerializeAddon;

      beforeEach(() => {
        scrollTerminal = new Terminal({ cols: 10, rows: 5, allowProposedApi: true });
        scrollAddon = new SerializeAddon();
        scrollTerminal.loadAddon(scrollAddon);
      });

      it('should serialize scroll region when margins are set', async () => {
        await writeP(scrollTerminal, '\x1b[2;4r');
        const buffer = (scrollTerminal as any)._core.buffer;
        assert.equal(buffer.scrollTop, 1, 'scrollTop should be 1');
        assert.equal(buffer.scrollBottom, 3, 'scrollBottom should be 3');
        const result = scrollAddon.serialize();
        assert.ok(result.includes('\x1b[2;4r'), result);
      });

      it('should not serialize scroll region when excludeModes is true', async () => {
        await writeP(scrollTerminal, '\x1b[2;4r');
        const result = scrollAddon.serialize({ excludeModes: true });
        assert.ok(!result.includes('\x1b[2;4r'), result);
      });

      it('should restore scroll region correctly when deserialized', async () => {
        await writeP(scrollTerminal, '\x1b[2;4r');
        const serialized = scrollAddon.serialize();
        const terminal2 = new Terminal({ cols: 10, rows: 5, allowProposedApi: true });
        terminal2.loadAddon(new SerializeAddon());
        await writeP(terminal2, serialized);
        const buffer = (terminal2 as any)._core.buffer;
        assert.equal(buffer.scrollTop, 1);
        assert.equal(buffer.scrollBottom, 3);
      });

      it('should leave the cursor where it is when restoring the scroll region', async () => {
        // DECSTBM moves the cursor home, after the serialized cursor position was restored
        await writeP(scrollTerminal, '\x1b[2;4rabc\x1b[3;5Hdef');
        const terminal2 = new Terminal({ cols: 10, rows: 5, allowProposedApi: true });
        await writeP(terminal2, scrollAddon.serialize());
        assert.equal(terminal2.buffer.active.cursorX, scrollTerminal.buffer.active.cursorX);
        assert.equal(terminal2.buffer.active.cursorY, scrollTerminal.buffer.active.cursorY);
        await writeP(scrollTerminal, 'XY');
        await writeP(terminal2, 'XY');
        const rows = (t: Terminal): string[] => [0, 1, 2, 3, 4].map(y => t.buffer.active.getLine(y)!.translateToString(true));
        assert.deepEqual(rows(terminal2), rows(scrollTerminal));
      });
    });

    describe('origin mode', () => {
      // Origin mode (DECOM) moves the cursor home when it is set, and a cursor restore (DECRC)
      // brings back the origin mode it saved, so only the order of what is written can keep
      // the cursor where the program left it.
      const rows = (t: Terminal): string[] => [0, 1, 2, 3, 4].map(y => t.buffer.active.getLine(y)!.translateToString(true));

      async function expectRestored(program: string): Promise<void> {
        const original = new Terminal({ cols: 10, rows: 5, allowProposedApi: true });
        const addon = new SerializeAddon();
        original.loadAddon(addon);
        await writeP(original, program);
        assert.equal(original.modes.originMode, true, 'the program set origin mode');
        const restored = new Terminal({ cols: 10, rows: 5, allowProposedApi: true });
        await writeP(restored, addon.serialize());
        assert.equal(restored.modes.originMode, true);
        assert.equal(restored.buffer.active.type, original.buffer.active.type);
        assert.deepEqual(
          [restored.buffer.active.cursorX, restored.buffer.active.cursorY],
          [original.buffer.active.cursorX, original.buffer.active.cursorY]
        );
        // output that follows, relative and then addressed in origin mode, lands alike
        const after = 'XY\x1b[1;1HZ\x1b[2;2HW';
        await writeP(original, after);
        await writeP(restored, after);
        assert.deepEqual(rows(restored), rows(original));
      }

      it('keeps the cursor in a scroll region', () =>
        expectRestored('\x1b[2;4r\x1b[?6habc\x1b[2;3Hdef'));

      it('keeps the cursor without a scroll region', () =>
        expectRestored('\x1b[?6habc\x1b[3;5Hdef'));

      it('keeps the cursor on the alternate screen', () =>
        expectRestored('main\x1b[?1049h\x1b[2;4r\x1b[?6halt\x1b[2;3Hdef'));

      it('keeps a cursor waiting to wrap at the right margin', () =>
        expectRestored('\x1b[?6h\x1b[2;1H0123456789'));
    });

    describe('cursor visibility', () => {
      it('should serialize hidden cursor', async () => {
        await writeP(terminal, 'hello\x1b[?25l');
        assert.equal(terminal.modes.showCursor, false);
        const result = serializeAddon.serialize();
        assert.ok(result.includes('\x1b[?25l'), result);
      });

      it('should not serialize visible cursor (default state)', async () => {
        await writeP(terminal, 'hello');
        assert.equal(terminal.modes.showCursor, true);
        const result = serializeAddon.serialize();
        assert.ok(!result.includes('\x1b[?25l'), result);
        assert.ok(!result.includes('\x1b[?25h'), result);
      });

      it('should not serialize cursor visibility when excludeModes is true', async () => {
        await writeP(terminal, 'hello\x1b[?25l');
        const result = serializeAddon.serialize({ excludeModes: true });
        assert.ok(!result.includes('\x1b[?25l'), result);
      });

      it('should restore hidden cursor correctly when deserialized', async () => {
        await writeP(terminal, 'hello\x1b[?25l');
        const serialized = serializeAddon.serialize();
        const terminal2 = new Terminal({ cols: 10, rows: 2, allowProposedApi: true });
        terminal2.loadAddon(new SerializeAddon());
        await writeP(terminal2, serialized);
        assert.equal(terminal2.modes.showCursor, false);
      });
    });

    describe('lines longer than cols', () => {
      // A column shrink on the alt buffer leaves its lines at the old length, see
      // https://github.com/xtermjs/xterm.js/issues/6228
      let longLineTerminal: Terminal;
      let longLineAddon: SerializeAddon;

      beforeEach(async () => {
        longLineTerminal = new Terminal({ cols: 20, rows: 4, allowProposedApi: true });
        longLineAddon = new SerializeAddon();
        longLineTerminal.loadAddon(longLineAddon);
        await writeP(longLineTerminal, '\x1b[?1049h\x1b[1;1Hwide row zero\x1b[2;1Hwide row one\x1b[3;1Hwide row two\x1b[4;1Hwide row three');
        longLineTerminal.resize(10, 4);
      });

      async function replay(): Promise<Terminal> {
        const replayTerminal = new Terminal({ cols: 10, rows: 4, allowProposedApi: true });
        await writeP(replayTerminal, longLineAddon.serialize());
        return replayTerminal;
      }

      function getRows(target: Terminal): string[] {
        const rows: string[] = [];
        for (let y = 0; y < target.rows; y++) {
          rows.push(target.buffer.active.getLine(target.buffer.active.viewportY + y)!.translateToString(false, 0, target.cols));
        }
        return rows;
      }

      it('should not serialize cells past cols', async () => {
        await writeP(longLineTerminal, '\x1b[H' + 'row0 text ' + 'row1\x1b[K\r\n' + 'row2 more ' + 'row3\x1b[K');
        const replayTerminal = await replay();
        assert.deepEqual(getRows(replayTerminal), ['row0 text ', 'row1      ', 'row2 more ', 'row3      ']);
      });

      it('should erase the forced wrap filler within cols', async () => {
        // Row 0 ends in empty cells and row 1 continues it by autowrap
        await writeP(longLineTerminal, '\x1b[H' + 'abcdefghij' + 'k\x1b[K' + '\x1b[1;6H\x1b[K');
        const replayTerminal = await replay();
        assert.deepEqual(getRows(replayTerminal), ['abcde     ', 'k         ', 'wide row t', 'wide row t']);
        assert.equal(replayTerminal.buffer.active.getLine(1)!.isWrapped, true);
      });
    });
  });

  describe('hyperlinks (OSC 8)', () => {
    const CLOSE = '\x1b]8;;\x1b\\';

    function open(uri: string, params: string = ''): string {
      return `\x1b]8;${params};${uri}\x1b\\`;
    }

    function link(uri: string, text: string, params: string = ''): string {
      return `${open(uri, params)}${text}${CLOSE}`;
    }

    function source(cols: number, rows: number): { terminal: Terminal, addon: SerializeAddon } {
      const t = new Terminal({ cols, rows, allowProposedApi: true });
      const addon = new SerializeAddon();
      t.loadAddon(addon);
      return { terminal: t, addon };
    }

    async function replay(from: Terminal, output: string): Promise<Terminal> {
      const t = new Terminal({ cols: from.cols, rows: from.rows, allowProposedApi: true });
      await writeP(t, output);
      return t;
    }

    function linkService(t: Terminal): IOscLinkService {
      return (t as any)._core._oscLinkService;
    }

    /** A cell as text: its characters, link address, link id and its own underline style. */
    function cellText(t: Terminal, cell: IBufferCell): string {
      const data = cell as unknown as IAttributeData;
      const linkId = (data.bg & BgFlags.HAS_EXTENDED) ? data.extended.urlId : 0;
      const linkData = linkId ? linkService(t).getLinkData(linkId) : undefined;
      let underline: number = UnderlineStyle.NONE;
      if (data.fg & FgFlags.UNDERLINE) {
        if (data.bg & BgFlags.HAS_EXTENDED) {
          const own = data.extended.clone();
          own.urlId = 0;
          underline = own.underlineStyle;
        } else {
          underline = UnderlineStyle.SINGLE;
        }
      }
      return `${cell.getChars()}|${linkData?.uri ?? ''}|${linkData?.id ?? ''}|${underline}`;
    }

    function grid(t: Terminal, type: 'normal' | 'alternate' = 'normal', start: number = 0, end?: number): string[][] {
      const buffer = type === 'normal' ? t.buffer.normal : t.buffer.alternate;
      const rows: string[][] = [];
      for (let y = start; y < (end ?? buffer.length); y++) {
        const line = buffer.getLine(y)!;
        const row: string[] = [];
        for (let x = 0; x < t.cols; x++) {
          row.push(cellText(t, line.getCell(x)!));
        }
        rows.push(row);
      }
      return rows;
    }

    function count(output: string, part: string): number {
      return output.split(part).length - 1;
    }

    /**
     * Fails when a hyperlink is open while anything but its own cells is written: a cursor move, an
     * erase, a mode, the next link. A row separator is allowed only when the link goes on with the
     * text right after it; a link may stay open only as the very last thing written (the pen).
     */
    function assertNoSpread(output: string): void {
      const tokenizer = /(\x1b\]8;[^;\x1b]*;([^\x1b]*)\x1b\\)|(\x1b\[[\x30-\x3f]*[\x20-\x2f]*([\x40-\x7e]))|(\x1b[^[\]])|(\r\n)|([^\x1b\r]+)|([\s\S])/gy;
      const tokens: { kind: string, raw: string }[] = [];
      for (const m of output.matchAll(tokenizer)) {
        if (m[1]) tokens.push({ kind: m[2] ? 'open' : 'close', raw: m[0] });
        else if (m[3]) tokens.push({ kind: m[4] === 'm' ? 'sgr' : 'control', raw: m[0] });
        else if (m[5]) tokens.push({ kind: 'control', raw: m[0] });
        else if (m[6]) tokens.push({ kind: 'newline', raw: m[0] });
        else if (m[7]) tokens.push({ kind: 'text', raw: m[0] });
        else tokens.push({ kind: 'control', raw: m[0] });
      }
      assert.equal(tokens.map(t => t.raw).join(''), output, 'every character is tokenized');
      let isOpen = false;
      for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i];
        const at = `token ${i} ${JSON.stringify(token.raw)} in ${JSON.stringify(output)}`;
        switch (token.kind) {
          case 'open':
            assert.isFalse(isOpen, `a link opened inside another: ${at}`);
            isOpen = true;
            break;
          case 'close':
            isOpen = false;
            break;
          case 'newline':
            if (isOpen) {
              const next = tokens.slice(i + 1).find(t => t.kind !== 'sgr');
              assert.equal(next?.kind, 'text', `a link stayed open across a row it does not go on in: ${at}`);
            }
            break;
          case 'control':
            assert.isFalse(isOpen, `a link is open while a control is written: ${at}`);
            break;
        }
      }
      if (isOpen) {
        assert.equal(tokens[tokens.length - 1].kind, 'open', 'only the pen\'s link is left open, written last');
      }
    }

    async function assertRoundTrip(t: Terminal, addon: SerializeAddon): Promise<string> {
      const output = addon.serialize();
      const copy = await replay(t, output);
      assert.deepEqual(grid(copy), grid(t), 'normal buffer');
      assert.equal(copy.buffer.active.type, t.buffer.active.type);
      if (t.buffer.active.type === 'alternate') {
        assert.deepEqual(grid(copy, 'alternate'), grid(t, 'alternate'), 'alternate buffer');
      }
      assertNoSpread(output);
      return output;
    }

    describe('links are written', () => {
      it('around the cells of a link, with no underline of their own', async () => {
        const { terminal: t, addon } = source(20, 2);
        await writeP(t, link('https://example.com', 'the docs') + '\r\n');
        assert.equal(addon.serialize(), `${open('https://example.com')}the docs${CLOSE}\x1b[1B\x1b[8D`);
      });

      it('with its id', async () => {
        const { terminal: t, addon } = source(20, 2);
        await writeP(t, link('https://example.com', 'docs', 'id=intro'));
        assert.equal(addon.serialize(), `${open('https://example.com', 'id=intro')}docs${CLOSE}`);
      });

      it('once for a link that wraps onto the next row', async () => {
        const { terminal: t, addon } = source(10, 3);
        await writeP(t, link('https://example.com', 'abcdefghijklmno'));
        const output = await assertRoundTrip(t, addon);
        assert.equal(count(output, open('https://example.com')), 1);
      });

      it('once for a link that goes on after a line break', async () => {
        const { terminal: t, addon } = source(10, 3);
        await writeP(t, open('https://example.com') + 'abcdefghij\r\nklm' + CLOSE);
        const output = await assertRoundTrip(t, addon);
        assert.equal(count(output, open('https://example.com')), 1);
      });

      it('not at all for a cell whose link has no data', async () => {
        const { terminal: t, addon } = source(20, 2);
        await writeP(t, link('https://example.com', 'gone'));
        const cell = t.buffer.active.getLine(0)!.getCell(0)! as unknown as IAttributeData;
        (linkService(t) as any)._dataByLinkId.delete(cell.extended.urlId);
        assert.equal(addon.serialize(), 'gone');
      });

      it('not when the serialized range holds no link', async () => {
        const { terminal: t, addon } = source(20, 3);
        await writeP(t, 'plain\r\n' + link('https://example.com', 'linked'));
        assert.notInclude(addon.serialize({ range: { start: 0, end: 0 } }), '\x1b]8');
      });
    });

    describe('round trip', () => {
      const cases: [string, number, number, string][] = [
        ['the report\'s line', 20, 3, link('https://example.com', 'the docs') + '\r\n'],
        ['an id', 20, 3, link('https://example.com', 'one', 'id=a') + ' and ' + link('https://example.com', 'two', 'id=a')],
        ['two links side by side', 20, 3, link('https://a.example', 'ab') + link('https://b.example', 'cd')],
        ['one address under two ids', 20, 3, link('https://a.example', 'ab', 'id=1') + link('https://a.example', 'cd', 'id=2')],
        ['one address twice without an id', 20, 3, link('https://a.example', 'ab') + link('https://a.example', 'cd')],
        ['a link ending at the row\'s last cell', 10, 3, '12345' + link('https://a.example', '67890') + '\r\nnext'],
        ['a wrapped link', 10, 4, 'x' + link('https://a.example', 'abcdefghijklmnopqrstu') + 'y'],
        ['wide characters', 10, 4, link('https://a.example', '中文') + ' ' + link('https://b.example', '1234567中文')],
        ['colours and a link', 20, 3, '\x1b[31;42m' + link('https://a.example', 'red') + '\x1b[0m plain'],
        ['a link before a gap and an erase', 20, 3, link('https://a.example', 'ab') + '   cd\x1b[44m' + link('https://b.example', 'ef') + '\x1b[3X'],
        ['a link on the row before plain text', 20, 3, link('https://a.example', 'ab') + '\r\nplain'],
        ['links in the alternate screen', 20, 3, link('https://normal.example', 'normal') + '\x1b[?1049h' + link('https://alt.example', 'alt') + '\r\nafter']
      ];
      for (const [name, cols, rows, data] of cases) {
        it(name, async () => {
          const { terminal: t, addon } = source(cols, rows);
          await writeP(t, data);
          await assertRoundTrip(t, addon);
        });
      }

      it('the scrollback option', async () => {
        const { terminal: t, addon } = source(20, 3);
        for (let i = 0; i < 8; i++) {
          await writeP(t, link(`https://example.com/${i}`, `row ${i}`) + '\r\n');
        }
        const copy = await replay(t, addon.serialize({ scrollback: 2 }));
        const length = t.buffer.normal.length;
        assert.deepEqual(grid(copy), grid(t, 'normal', length - 5, length));
      });

      it('a range that starts inside a link', async () => {
        const { terminal: t, addon } = source(10, 4);
        await writeP(t, link('https://example.com', 'abcdefghijklmno') + ' tail');
        const output = addon.serialize({ range: { start: 1, end: 1 } });
        const copy = await replay(t, output);
        assert.deepEqual(grid(copy, 'normal', 0, 1), grid(t, 'normal', 1, 2));
        assertNoSpread(output);
      });
    });

    describe('the pen', () => {
      async function assertNextOutputLandsAlike(data: string, next: string): Promise<string> {
        const { terminal: t, addon } = source(20, 3);
        await writeP(t, data);
        const output = addon.serialize();
        const copy = await replay(t, output);
        await writeP(t, next);
        await writeP(copy, next);
        assert.deepEqual(grid(copy), grid(t), 'normal buffer');
        assert.deepEqual(grid(copy, 'alternate'), grid(t, 'alternate'), 'alternate buffer');
        assertNoSpread(output);
        return output;
      }

      it('stays in a link a program left open', async () => {
        const output = await assertNextOutputLandsAlike(open('https://example.com', 'id=x') + 'abc', 'def');
        assert.isTrue(output.endsWith(open('https://example.com', 'id=x')));
      });

      it('is out of a link a program closed', async () => {
        await assertNextOutputLandsAlike(link('https://example.com', 'abc'), 'def');
      });

      it('is in its link after the alternate screen and the modes', async () => {
        const output = await assertNextOutputLandsAlike('x\x1b[?1049h\x1b[?2004h\x1b[?1000h' + open('https://example.com') + 'abc', 'def');
        assert.isTrue(output.endsWith(open('https://example.com')));
      });

      it('does not carry a link into the alternate screen', async () => {
        await assertNextOutputLandsAlike(open('https://example.com') + 'abc\x1b[?1049hplain', 'def');
      });
    });

    describe('no borrowed underline', () => {
      it('a linked cell is written with no SGR underline', async () => {
        const { terminal: t, addon } = source(20, 3);
        await writeP(t, link('https://example.com', 'abc'));
        const output = await assertRoundTrip(t, addon);
        assert.notMatch(output, /\x1b\[[0-9;:]*m/);
      });

      for (const [name, sgr] of [['single', '\x1b[4m'], ['curly', '\x1b[4:3m'], ['coloured', '\x1b[4:3;58:5:9m']]) {
        it(`an underlined linked cell keeps both (${name})`, async () => {
          const { terminal: t, addon } = source(20, 3);
          await writeP(t, `${sgr}${link('https://example.com', 'abc')}\x1b[24m plain`);
          await assertRoundTrip(t, addon);
        });
      }
    });

    describe('hyperlinkLimit', () => {
      const COLS = 80;
      const ROWS = 6;

      async function checkerboard(address: (row: number, col: number) => string): Promise<{ terminal: Terminal, addon: SerializeAddon }> {
        const board = source(COLS, ROWS);
        const rows: string[] = [];
        for (let row = 0; row < ROWS; row++) {
          let text = '';
          for (let col = 0; col < COLS; col++) {
            text += col % 2 === 0 ? link(address(row, col), 'L') : 'u';
          }
          rows.push(text);
        }
        await writeP(board.terminal, rows.join('\r\n'));
        return board;
      }

      function linkedCells(t: Terminal, row: number): number {
        return grid(t, 'normal', row, row + 1)[0].filter(cell => cell.split('|')[1] !== '').length;
      }

      for (const [name, address] of [
        ['a long address', (row: number, col: number) => `https://example.com/${'x'.repeat(300)}/${row}/${col}`],
        ['a short address', (row: number, col: number) => `h:${row}${col}`]
      ] as [string, (row: number, col: number) => string][]) {
        it(`bounds a checkerboard of links with ${name}`, async () => {
          const limit = 500;
          const { terminal: t, addon } = await checkerboard(address);
          const output = addon.serialize({ hyperlinkLimit: limit });
          const plain = ROWS * (COLS + 2);
          assert.isAtMost(output.length, ROWS * (limit + 16) + plain);
          assertNoSpread(output);
          const copy = await replay(t, output);
          for (let row = 0; row < ROWS; row++) {
            const linked = linkedCells(copy, row);
            assert.isAbove(linked, 0, `row ${row} keeps the links that fit`);
            assert.isBelow(linked, COLS / 2, `row ${row} drops the links past the limit`);
            // the links that are written are the row's first ones, unchanged
            assert.deepEqual(grid(copy, 'normal', row, row + 1)[0].slice(0, linked * 2 - 1), grid(t, 'normal', row, row + 1)[0].slice(0, linked * 2 - 1));
          }
        });
      }

      it('writes every link without a limit', async () => {
        const { terminal: t, addon } = await checkerboard((row, col) => `h:${row}${col}`);
        const output = addon.serialize();
        assert.equal(count(output, CLOSE), ROWS * COLS / 2);
        assert.deepEqual(grid(await replay(t, output)), grid(t));
      });

      it('restores the pen\'s link only if it fits', async () => {
        const address = `https://example.com/${'x'.repeat(100)}`;
        const { terminal: t, addon } = source(20, 3);
        await writeP(t, open(address));
        assert.isTrue(addon.serialize({ hyperlinkLimit: 200 }).endsWith(open(address)));
        assert.notInclude(addon.serialize({ hyperlinkLimit: 100 }), '\x1b]8');
      });

      it('writes no link at all with a limit of 0, and no borrowed underline', async () => {
        const { terminal: t, addon } = source(20, 3);
        await writeP(t, link('https://example.com', 'the docs') + '\r\n' + open('https://example.com/open') + 'pen');
        const output = addon.serialize({ hyperlinkLimit: 0 });
        assert.notInclude(output, '\x1b]8');
        assert.notMatch(output, /\x1b\[[0-9;:]*m/);
        const copy = await replay(t, output);
        assert.equal(copy.buffer.active.getLine(0)!.translateToString(true), 'the docs');
        assert.isTrue(grid(copy).flat().every(cell => cell.split('|')[1] === ''));
      });
    });

    describe('hostile input', () => {
      /** Every character up to U+00FF a program can send, and some beyond it. */
      function everyCharacter(except: string): string {
        let s = '';
        for (let c = 0x01; c <= 0xff; c++) {
          const ch = String.fromCharCode(c);
          if (!except.includes(ch)) {
            s += ch;
          }
        }
        return s + '\u2028\ufeff\uffff😀 ';
      }

      it('an address and an id come back identical and write nothing else', async () => {
        // BEL, CAN, SUB, ESC and the C1 controls end or abort the sequence; ';' and ':' end an id.
        // The other C0 controls are let in and dropped by the parser.
        let terminators = '\x07\x18\x1a\x1b';
        for (let c = 0x80; c <= 0x9f; c++) {
          terminators += String.fromCharCode(c);
        }
        const uri = everyCharacter(terminators);
        const id = everyCharacter(terminators + ';:') + ' \t';
        const { terminal: t, addon } = source(20, 3);
        // a parameter after the id keeps the parser's trim off the id's trailing whitespace
        await writeP(t, `\x1b]8;id=${id}:k=v;${uri}\x1b\\abc${CLOSE}def`);
        const cell = t.buffer.active.getLine(0)!.getCell(0)! as unknown as IAttributeData;
        const data = linkService(t).getLinkData(cell.extended.urlId)!;
        // all of it but what the parser drops (C0 controls, U+FEFF) got past the parser, or this
        // proves little; the id ends in a space, which the parser's trim would take on the way back
        const parsed = (s: string): string => s.replace(/[\x00-\x1f\ufeff]/g, '');
        assert.equal(data.uri, parsed(uri));
        assert.equal(data.id, parsed(id));
        assert.isTrue(data.id!.endsWith(' '));
        const output = await assertRoundTrip(t, addon);
        const copy = await replay(t, output);
        assert.deepEqual(copy.modes, t.modes);
        assert.equal(copy.buffer.active.cursorX, t.buffer.active.cursorX);
        assert.equal(copy.buffer.active.cursorY, t.buffer.active.cursorY);
      });
    });
  });

  describe('html', () => {
    it('empty terminal with selection turned off', () => {
      const output = serializeAddon.serializeAsHTML();
      assert.notEqual(output, '');
      assert.equal((output.match(/<div><span> {10}<\/span><\/div>/g) ?? []).length, 2);
    });

    it('empty terminal with no selection', () => {
      const output = serializeAddon.serializeAsHTML({
        onlySelection: true
      });
      assert.equal(output, '');
    });

    it('line longer than cols', async () => {
      // A column shrink on the alt buffer leaves its lines at the old length, see
      // https://github.com/xtermjs/xterm.js/issues/6228
      terminal.resize(20, 2);
      await writeP(terminal, '\x1b[?1049hwide row zero');
      terminal.resize(10, 2);

      const output = serializeAddon.serializeAsHTML();
      assert.equal((output.match(/<div><span>wide row z<\/span><\/div>/g) ?? []).length, 1, output);
    });

    it('basic terminal with selection', async () => {
      await writeP(terminal, ' terminal ');
      terminal.select(1, 0, 8);

      const output = serializeAddon.serializeAsHTML({
        onlySelection: true
      });
      assert.equal((output.match(/<div><span>terminal<\/span><\/div>/g) ?? []).length, 1, output);
    });

    it('basic terminal with html unsafe chars', async () => {
      await writeP(terminal, ' <a>&pi; ');
      terminal.select(1, 0, 7);

      const output = serializeAddon.serializeAsHTML({
        onlySelection: true
      });
      assert.equal((output.match(/<div><span>&lt;a>&amp;pi;<\/span><\/div>/g) ?? []).length, 1, output);
    });

    it('serializes rows within a provided range', async () => {
      await writeP(terminal, 'bye hello\r\nworld');
      const output = serializeAddon.serializeAsHTML({
        range: {
          startLine: 0,
          endLine: 0,
          startCol: 4
        }
      });
      const rowMatches = output.match(/<div><span>.*?<\/span><\/div>/g) ?? [];
      assert.equal(rowMatches.length, 1, output);
      assert.ok(rowMatches[0]?.includes('hello'));
      assert.ok(!output.includes('bye'));
      assert.ok(!output.includes('world'));
    });

    it('cells with bold styling', async () => {
      await writeP(terminal, ' ' + sgr('1') + 'terminal' + sgr('22') + ' ');

      const output = serializeAddon.serializeAsHTML();
      assert.equal((output.match(/<span style='font-weight: bold;'>terminal<\/span>/g) ?? []).length, 1, output);
    });

    it('cells with italic styling', async () => {
      await writeP(terminal, ' ' + sgr('3') + 'terminal' + sgr('23') + ' ');

      const output = serializeAddon.serializeAsHTML();
      assert.equal((output.match(/<span style='font-style: italic;'>terminal<\/span>/g) ?? []).length, 1, output);
    });

    it('cells with inverse styling', async () => {
      await writeP(terminal, ' ' + sgr('7') + 'terminal' + sgr('27') + ' ');

      const output = serializeAddon.serializeAsHTML();
      assert.equal((output.match(/<span style='color: #000000; background-color: #BFBFBF;'>terminal<\/span>/g) ?? []).length, 1, output);
    });

    it('cells with underline styling', async () => {
      await writeP(terminal, ' ' + sgr('4') + 'terminal' + sgr('24') + ' ');

      const output = serializeAddon.serializeAsHTML();
      assert.equal((output.match(/<span style='text-decoration: underline;'>terminal<\/span>/g) ?? []).length, 1, output);
    });

    it('cells with double underline styling', async () => {
      await writeP(terminal, ' ' + sgr('4:2') + 'terminal' + sgr('24') + ' ');

      const output = serializeAddon.serializeAsHTML();
      assert.equal((output.match(/<span style='text-decoration: underline double;'>terminal<\/span>/g) ?? []).length, 1, output);
    });

    it('cells with curly underline styling', async () => {
      await writeP(terminal, ' ' + sgr('4:3') + 'terminal' + sgr('24') + ' ');

      const output = serializeAddon.serializeAsHTML();
      assert.equal((output.match(/<span style='text-decoration: underline wavy;'>terminal<\/span>/g) ?? []).length, 1, output);
    });

    it('cells with dotted underline styling', async () => {
      await writeP(terminal, ' ' + sgr('4:4') + 'terminal' + sgr('24') + ' ');

      const output = serializeAddon.serializeAsHTML();
      assert.equal((output.match(/<span style='text-decoration: underline dotted;'>terminal<\/span>/g) ?? []).length, 1, output);
    });

    it('cells with dashed underline styling', async () => {
      await writeP(terminal, ' ' + sgr('4:5') + 'terminal' + sgr('24') + ' ');

      const output = serializeAddon.serializeAsHTML();
      assert.equal((output.match(/<span style='text-decoration: underline dashed;'>terminal<\/span>/g) ?? []).length, 1, output);
    });

    it('cells with underline color (palette)', async () => {
      await writeP(terminal, ' ' + sgr('4', '58;5;46') + 'terminal' + sgr('24') + ' ');

      const output = serializeAddon.serializeAsHTML();
      assert.ok(output.includes('text-decoration: underline;'), output);
      assert.ok(output.includes('text-decoration-color: #00ff00;'), output);
    });

    it('cells with underline color (RGB)', async () => {
      await writeP(terminal, ' ' + sgr('4', '58;2;255;128;64') + 'terminal' + sgr('24') + ' ');

      const output = serializeAddon.serializeAsHTML();
      assert.ok(output.includes('text-decoration: underline;'), output);
      assert.ok(output.includes('text-decoration-color: #ff8040;'), output);
    });

    it('cells with invisible styling', async () => {
      await writeP(terminal, ' ' + sgr('8') + 'terminal' + sgr('28') + ' ');

      const output = serializeAddon.serializeAsHTML();
      assert.equal((output.match(/<span style='visibility: hidden;'>terminal<\/span>/g) ?? []).length, 1, output);
    });

    it('cells with dim styling', async () => {
      await writeP(terminal, ' ' + sgr('2') + 'terminal' + sgr('22') + ' ');

      const output = serializeAddon.serializeAsHTML();
      assert.equal((output.match(/<span style='opacity: 0.5;'>terminal<\/span>/g) ?? []).length, 1, output);
    });

    it('cells with strikethrough styling', async () => {
      await writeP(terminal, ' ' + sgr('9') + 'terminal' + sgr('29') + ' ');

      const output = serializeAddon.serializeAsHTML();
      assert.equal((output.match(/<span style='text-decoration: line-through;'>terminal<\/span>/g) ?? []).length, 1, output);
    });

    it('cells with combined styling', async () => {
      await writeP(terminal, sgr('1') + ' ' + sgr('9') + 'termi' + sgr('22') + 'nal' + sgr('29') + ' ');

      const output = serializeAddon.serializeAsHTML();
      assert.equal((output.match(/<span style='font-weight: bold;'> <\/span>/g) ?? []).length, 1, output);
      assert.equal((output.match(/<span style='font-weight: bold; text-decoration: line-through;'>termi<\/span>/g) ?? []).length, 1, output);
      assert.equal((output.match(/<span style='text-decoration: line-through;'>nal<\/span>/g) ?? []).length, 1, output);
    });

    it('cells with color styling', async () => {
      await writeP(terminal, ' ' + sgr('38;5;46') + 'terminal' + sgr('39') + ' ');

      const output = serializeAddon.serializeAsHTML();
      assert.equal((output.match(/<span style='color: #00ff00;'>terminal<\/span>/g) ?? []).length, 1, output);
    });

    it('cells with background styling', async () => {
      await writeP(terminal, ' ' + sgr('48;5;46') + 'terminal' + sgr('49') + ' ');

      const output = serializeAddon.serializeAsHTML();
      assert.equal((output.match(/<span style='background-color: #00ff00;'>terminal<\/span>/g) ?? []).length, 1, output);
    });

    it('empty terminal with default options', async () => {
      const output = serializeAddon.serializeAsHTML();
      assert.equal((output.match(/color: #000000; background-color: #ffffff; font-family: monospace; font-size: 15px;/g) ?? []).length, 1, output);
    });

    it('empty terminal with custom options', async () => {
      terminal.options.fontFamily = 'verdana';
      terminal.options.fontSize = 20;
      terminal.options.theme = {
        foreground: '#ff00ff',
        background: '#00ff00'
      };
      const output = serializeAddon.serializeAsHTML({
        includeGlobalBackground: true
      });
      assert.equal((output.match(/color: #ff00ff; background-color: #00ff00; font-family: verdana; font-size: 20px;/g) ?? []).length, 1, output);
    });

    it('empty terminal with background included', async () => {
      const output = serializeAddon.serializeAsHTML({
        includeGlobalBackground: true
      });
      assert.equal((output.match(/color: #ffffff; background-color: #000000; font-family: monospace; font-size: 15px;/g) ?? []).length, 1, output);
    });

    it('cells with custom color styling', async () => {
      terminal.options.theme.black = '#ffa500';
      terminal.options.theme = { ... terminal.options.theme };

      await writeP(terminal, ' ' + sgr('38;5;0') + 'terminal' + sgr('39') + ' ');

      const output = serializeAddon.serializeAsHTML();
      assert.equal((output.match(/<span style='color: #ffa500;'>terminal<\/span>/g) ?? []).length, 1, output);
    });

    it('cells with color styling - xterm headless', async () => {
      // a headless terminal doesn't have a themeservice
      (terminal as any)._core._themeService = undefined;

      await writeP(terminal, ' ' + sgr('38;5;46') + 'terminal' + sgr('39') + ' ');

      const output = serializeAddon.serializeAsHTML();
      assert.equal((output.match(/<span style='color: #00ff00;'>terminal<\/span>/g) ?? []).length, 1, output);
    });
  });
});
