/**
 * The window onto the buffer and the commands that scroll it, ported from
 * Neovim's `move.c` (`update_topline`, `scroll_cursor_top`,
 * `scroll_cursor_bot`, `scroll_cursor_halfway`, `cursor_correct`,
 * `scrollup`, `scrolldown`, `scroll_redraw`, `pagescroll`) and the
 * normal-mode commands in `normal.c` (`nv_scroll`, `nv_scroll_line`,
 * `nv_halfpage`, `nv_page`, `nv_zet`).
 *
 * Lines wider than the window wrap ('wrap'), as in the editor on the page,
 * which shows 'columns' cells of text per row. There are no folds, filler
 * or concealed lines, and no line is taller than the window. Line numbers
 * here are 1-based, as in Neovim.
 *
 * Neovim's `<C-d>`, `<C-u>`, `<C-f>` and `<C-b>` scroll by screen rows
 * ('smoothscroll' for a moment), which only differs from scrolling by lines
 * where lines wrap; here they scroll by lines.
 */
import type { ScrollCommand } from "./commands";
import type { Editor } from "./editor";
import {
  MAXCOL as MAXCOL_COL,
  byteLength,
  colForByte,
  cursorVcol,
  lineWidth,
  prevCol,
} from "./text";

/** Neovim's height of a line past either end of the buffer. */
const MAXCOL = 0x7fffffff;

/** The cursor line, 1-based. */
function cln(editor: Editor): number {
  return editor.cursor.line + 1;
}

function setCln(editor: Editor, lnum: number): void {
  editor.cursor.line = lnum - 1;
}

function topline(editor: Editor): number {
  return editor.view.topline + 1;
}

function setTopline(editor: Editor, lnum: number): void {
  editor.view.topline = lnum - 1;
}

function height(editor: Editor): number {
  return editor.options.height;
}

function so(editor: Editor): number {
  return editor.options.scrolloff;
}

function width(editor: Editor): number {
  return editor.options.columns;
}

/**
 * The screen rows line `lnum` takes when it wraps (Neovim's
 * `plines_win_nofill` with `limit_winheight`), or `MAXCOL` outside the
 * buffer.
 */
function plines(editor: Editor, lnum: number): number {
  if (lnum < 1 || lnum > editor.lineCount) return MAXCOL;
  // A line taller than the window counts as filling it.
  return Math.min(
    lineRows(editor.lines[lnum - 1] ?? "", editor.options),
    height(editor),
  );
}

/** The screen rows a line takes in a window `columns` cells wide. */
export function lineRows(
  line: string,
  options: { readonly columns: number; readonly tabstop: number },
): number {
  const col = lineWidth(line, options.tabstop);
  if (col <= options.columns) return 1;
  return Math.ceil((col - options.columns) / options.columns) + 1;
}

/**
 * Neovim's `comp_botline`: the line just below the last one the window
 * shows whole (`w_botline`), and the rows left below that one
 * (`w_empty_rows`).
 */
function bottom(editor: Editor): { botline: number; emptyRows: number } {
  let done = 0;
  let lnum = topline(editor);
  for (; lnum <= editor.lineCount; lnum++) {
    const n = plines(editor, lnum);
    if (done + n > height(editor)) break;
    done += n;
  }
  return { botline: lnum, emptyRows: done === 0 ? 0 : height(editor) - done };
}

/** Neovim's `w_botline`: the line just below the window. */
export function botline(editor: Editor): number {
  return bottom(editor).botline;
}

/** Neovim's `w_empty_rows`: rows below the last whole line. */
function emptyRows(editor: Editor): number {
  return bottom(editor).emptyRows;
}

/**
 * Neovim's `check_cursor_moved` for the topline: moving the cursor to
 * another line means the topline has to be checked again.
 */
function checkCursorMoved(editor: Editor): void {
  if (editor.cursor.line !== editor.view.validLine) {
    editor.view.valid = false;
    editor.view.validLine = editor.cursor.line;
  }
}

/** Neovim's `check_top_offset`: fewer than 'scrolloff' lines above the cursor. */
function checkTopOffset(editor: Editor): boolean {
  const off = so(editor);
  if (cln(editor) >= topline(editor) + off) return false;
  let n = 0;
  let lnum = cln(editor);
  while (n < off) {
    lnum--;
    if (lnum < topline(editor)) break;
    n += plines(editor, lnum);
  }
  return n < off;
}

/**
 * Neovim's `update_topline`: scroll so that the cursor line is in the
 * window with 'scrolloff' lines around it, if the cursor or the text moved
 * since the last check.
 */
export function updateTopline(editor: Editor): void {
  checkCursorMoved(editor);
  if (editor.view.valid) return;
  const off = so(editor);
  const h = height(editor);
  let checkBotline = false;
  if (editor.emptyBuffer) {
    setTopline(editor, 1);
  } else {
    let checkTop = false;
    if (topline(editor) > 1) {
      if (cln(editor) < topline(editor)) checkTop = true;
      else if (checkTopOffset(editor)) checkTop = true;
    }
    if (checkTop) {
      const halfheight = Math.max(Math.floor(h / 2) - 1, 2);
      const n = topline(editor) + off - cln(editor);
      if (n >= halfheight) {
        scrollCursorHalfway(editor, false, false);
      } else {
        scrollCursorTop(editor, 1, false);
        checkBotline = true;
      }
    } else {
      checkBotline = true;
    }
  }

  if (checkBotline) {
    const { botline: bot, emptyRows: empty } = bottom(editor);
    if (bot <= editor.lineCount) {
      if (cln(editor) < bot) {
        if (cln(editor) >= bot - off) {
          // Count the rows below the cursor line in the window.
          let n = empty;
          let lnum = cln(editor);
          let rows = 0;
          while (lnum < bot) {
            n += rows;
            if (n >= off) break;
            lnum++;
            rows = plines(editor, lnum);
          }
          if (n >= off) checkBotline = false;
        } else {
          checkBotline = false;
        }
      }
      if (checkBotline) {
        const lineCount = cln(editor) - bot + 1 + off;
        if (lineCount <= h + 1) scrollCursorBot(editor, 1, false);
        else scrollCursorHalfway(editor, false, false);
      }
    }
  }
  editor.view.valid = true;
}

/**
 * Neovim's `insert_check`, before each key in insert mode: after a key that
 * moved the cursor left by more than a tab, such as a line break, on the
 * row where 'scrolloff' starts, scroll one line up (Neovim does this to
 * save a redraw). Then show the cursor line and remember the window.
 */
export function insertCheck(editor: Editor): void {
  const s = editor.insert;
  if (!s) return;
  const counted = s.repeat > 0;
  if (
    editor.view.changed &&
    !s.didBackspace &&
    editor.view.topline === s.oldTopline &&
    !counted
  ) {
    const mincol = editor.view.wcol;
    // Neovim's `validate_cursor_col`.
    let col = cursorVcol(
      editor.text,
      editor.cursor.col,
      editor.options.tabstop,
      true,
    );
    const w = width(editor);
    if (col >= w) col -= (Math.floor((col - w) / w) + 1) * w;
    editor.view.wcol = col;
    if (
      editor.view.wcol < mincol - editor.options.tabstop &&
      editor.view.wrow === height(editor) - 1 - so(editor) &&
      cln(editor) !== topline(editor)
    ) {
      setTopline(editor, topline(editor) + 1);
      editor.view.valid = false;
    }
  }
  if (!counted) updateTopline(editor);
  s.didBackspace = false;
  if (!counted) validateCursor(editor);
  s.oldTopline = editor.view.topline;
}

/**
 * Neovim's `validate_cursor`: remember the cursor's screen column and row
 * (`w_wcol`, `w_wrow`). On a tab the normal mode cursor is on its last
 * cell.
 */
export function validateCursor(editor: Editor): void {
  updateTopline(editor);
  const w = width(editor);
  let wcol = cursorVcol(
    editor.text,
    editor.cursor.col,
    editor.options.tabstop,
    editor.inserting,
  );
  // Neovim's `curs_rows`: the rows of the lines above the cursor line.
  let wrow = 0;
  for (let lnum = topline(editor); lnum < cln(editor); lnum++)
    wrow += plines(editor, lnum);
  if (wcol >= w) {
    const n = Math.floor((wcol - w) / w) + 1;
    wcol -= n * w;
    wrow += n;
  }
  editor.view.wcol = wcol;
  editor.view.wrow = wrow;
}

/**
 * Neovim's `scroll_cursor_top`: lower the topline until the cursor line has
 * 'scrolloff' lines above it, scrolling at least `minScroll` lines. With
 * `always` (`zt`) the topline may also go up.
 */
export function scrollCursorTop(
  editor: Editor,
  minScroll: number,
  always: boolean,
): void {
  const off = so(editor);
  const lnum = cln(editor);
  const h = height(editor);
  let scrolled = 0;
  let used = plines(editor, lnum);
  if (lnum < topline(editor)) scrolled = used;
  let top = lnum - 1;
  let bot = lnum + 1;
  let newTopline = top + 1;
  let extra = 0;
  while (top > 0) {
    const i = plines(editor, top);
    if (top < topline(editor)) scrolled += i;
    if ((newTopline >= topline(editor) || scrolled > minScroll) && extra >= off)
      break;
    used += i;
    if (extra + i <= off && bot < editor.lineCount) used += plines(editor, bot);
    if (used > h) break;
    extra += i;
    newTopline = top;
    top--;
    bot++;
  }
  if (used > h) {
    scrollCursorHalfway(editor, false, false);
    return;
  }
  if (newTopline < topline(editor) || always) setTopline(editor, newTopline);
  setTopline(editor, Math.min(topline(editor), lnum));
  editor.view.valid = true;
}

/**
 * Neovim's `scroll_cursor_bot`: raise the topline until the cursor line has
 * 'scrolloff' lines below it, scrolling at least `minScroll` lines. With
 * `setTopbot` (`zb`) the cursor line first goes to the bottom row.
 */
export function scrollCursorBot(
  editor: Editor,
  minScroll: number,
  setTopbot: boolean,
): void {
  const lnum = cln(editor);
  const h = height(editor);
  const off = so(editor);
  let bot: number;
  let empty: number;
  if (setTopbot) {
    let used = 0;
    bot = lnum + 1;
    let loff = lnum + 1;
    for (;;) {
      loff--;
      const rows = plines(editor, loff);
      if (rows === MAXCOL || used + rows > h) break;
      setTopline(editor, loff);
      used += rows;
    }
    empty = used === 0 ? 0 : h - used;
  } else {
    ({ botline: bot, emptyRows: empty } = bottom(editor));
  }

  let used = plines(editor, lnum);
  let scrolled = 0;
  if (lnum >= bot) {
    scrolled = used;
    if (lnum === bot) scrolled -= empty;
  }
  let loff = lnum;
  let boff = lnum;
  let extra = 0;
  while (loff > 1) {
    if (
      (((scrolled <= 0 || scrolled >= minScroll) && extra >= off) ||
        boff + 1 > editor.lineCount) &&
      loff <= bot
    )
      break;
    loff--;
    const rows = plines(editor, loff);
    used = rows === MAXCOL ? MAXCOL : used + rows;
    if (used > h) break;
    if (loff >= bot) {
      scrolled += rows;
      if (loff === bot) scrolled -= empty;
    }
    if (boff < editor.lineCount) {
      boff++;
      const below = plines(editor, boff);
      used += below;
      if (used > h) break;
      if (extra < off || scrolled < minScroll) {
        extra += below;
        if (boff >= bot) {
          scrolled += below;
          if (boff === bot) scrolled -= empty;
        }
      }
    }
  }

  let lineCount: number;
  if (scrolled <= 0) {
    lineCount = 0;
  } else if (used > h) {
    lineCount = used;
  } else {
    lineCount = 0;
    let b = topline(editor) - 1;
    let i = 0;
    while (i < scrolled && b < bot) {
      b++;
      i += plines(editor, b);
      lineCount++;
    }
    if (i < scrolled) lineCount = 9999;
  }
  if (lineCount >= h && lineCount > minScroll) {
    scrollCursorHalfway(editor, false, true);
  } else if (lineCount > 0) {
    scrollup(editor, lineCount);
  }
  editor.view.valid = true;
}

/**
 * Neovim's `scroll_cursor_halfway`: put the cursor line in the middle of
 * the window, adding a line below and one above it in turn (above first
 * with `preferAbove`). With `atend` (`zz`) rows past the end of the buffer
 * count too.
 */
export function scrollCursorHalfway(
  editor: Editor,
  atend: boolean,
  preferAbove: boolean,
): void {
  const h = height(editor);
  let loff = cln(editor);
  let boff = cln(editor);
  let used = plines(editor, loff);
  let top = loff;
  outer: while (top > 1) {
    let above = 0;
    let below = 0;
    for (let round = 1; round <= 2; round++) {
      if (
        preferAbove
          ? round === 2 && below < above
          : round === 1 && below <= above
      ) {
        if (boff < editor.lineCount) {
          boff++;
          used += plines(editor, boff);
          if (used > h) break outer;
          below += 1;
        } else {
          below++;
          if (atend) used++;
        }
      }
      if (
        preferAbove
          ? round === 1 && below >= above
          : round === 1 && below > above
      ) {
        loff--;
        const rows = plines(editor, loff);
        used = rows === MAXCOL ? MAXCOL : used + rows;
        if (used > h) break outer;
        above += rows;
        top = loff;
      }
    }
  }
  setTopline(editor, top);
  editor.view.valid = true;
}

/**
 * Neovim's `cursor_correct`: move the cursor line so that it has
 * 'scrolloff' lines above and below it in the window, where the buffer
 * allows. Only the line changes.
 */
export function cursorCorrect(editor: Editor): void {
  const h = height(editor);
  let aboveWanted = so(editor);
  let belowWanted = so(editor);
  if (topline(editor) === 1) {
    aboveWanted = 0;
    belowWanted = Math.min(belowWanted, Math.floor(h / 2));
  }
  const bot = botline(editor);
  if (bot === editor.lineCount + 1) {
    belowWanted = 0;
    aboveWanted = Math.min(aboveWanted, Math.floor((h - 1) / 2));
  }
  const lnum = cln(editor);
  if (lnum >= topline(editor) + aboveWanted && lnum < bot - belowWanted) return;
  let top = topline(editor);
  let last = bot - 1;
  let above = 0;
  let below = 0;
  while ((above < aboveWanted || below < belowWanted) && top < last) {
    if (below < belowWanted && (below <= above || above >= aboveWanted)) {
      below += plines(editor, last);
      last--;
    }
    if (above < aboveWanted && (above < below || below >= belowWanted)) {
      above += plines(editor, top);
      top++;
    }
  }
  if (top === last || last === 0) {
    setCln(editor, top);
  } else if (top > last) {
    setCln(editor, last);
  } else {
    if (lnum < top && topline(editor) > 1) setCln(editor, top);
    if (lnum > last && bot <= editor.lineCount) setCln(editor, last);
  }
  checkCursorMoved(editor);
  editor.view.valid = true;
}

/**
 * Neovim's `scrollup` (`<C-e>`): the text moves up `count` lines, and the
 * cursor with it if it would leave the window at the top. Returns whether
 * the window moved.
 */
function scrollup(editor: Editor, count: number): boolean {
  const before = topline(editor);
  setTopline(editor, Math.min(before + count, editor.lineCount));
  if (cln(editor) < topline(editor)) {
    setCln(editor, topline(editor));
    editor.coladvance(editor.curswant);
  }
  return topline(editor) !== before;
}

/**
 * Neovim's `scrolldown` (`<C-y>`): the text moves down `count` lines, and
 * the cursor with it if it would leave the window at the bottom. Returns
 * whether the cursor moved.
 */
function scrolldown(editor: Editor, count: number): boolean {
  validateCursor(editor);
  let done = 0;
  for (let todo = count; todo > 0 && topline(editor) > 1; todo--) {
    setTopline(editor, topline(editor) - 1);
    done += plines(editor, topline(editor));
  }
  // The row of the last screen row of the cursor line.
  const virtcol = cursorVcol(
    editor.text,
    editor.cursor.col,
    editor.options.tabstop,
    editor.inserting,
  );
  let wrow =
    editor.view.wrow +
    done +
    plines(editor, cln(editor)) -
    1 -
    Math.floor(virtcol / width(editor));
  let moved = false;
  while (wrow >= height(editor) && cln(editor) > 1) {
    wrow -= plines(editor, cln(editor));
    setCln(editor, cln(editor) - 1);
    moved = true;
  }
  if (moved) editor.coladvance(editor.curswant);
  if (cln(editor) < topline(editor)) setCln(editor, topline(editor));
  return moved;
}

/** Neovim's `cursor_down` and `cursor_up` without updating the topline. */
function cursorStep(editor: Editor, down: boolean): boolean {
  const lnum = cln(editor);
  if (down ? lnum >= editor.lineCount : lnum <= 1) return false;
  setCln(editor, lnum + (down ? 1 : -1));
  editor.coladvance(editor.curswant);
  return true;
}

/**
 * Neovim's `scroll_redraw`: scroll `count` lines, then keep 'scrolloff'
 * lines around the cursor, moving it at least one line if the window could
 * not move.
 */
function scrollRedraw(editor: Editor, up: boolean, count: number): void {
  const prevTopline = topline(editor);
  const prevLnum = cln(editor);
  if (up) scrollup(editor, count);
  else scrolldown(editor, count);
  if (so(editor) > 0) {
    cursorCorrect(editor);
    checkCursorMoved(editor);
    editor.view.valid = true;
    while (topline(editor) === prevTopline) {
      if (up) {
        if (cln(editor) > prevLnum || !cursorStep(editor, true)) break;
      } else if (
        cln(editor) < prevLnum ||
        prevTopline === 1 ||
        !cursorStep(editor, false)
      ) {
        break;
      }
      checkCursorMoved(editor);
      editor.view.valid = true;
    }
  }
  if (cln(editor) !== prevLnum) editor.coladvance(editor.curswant);
}

/** `<C-e>` and `<C-y>`: Neovim's `nv_scroll_line`. */
export function scrollLines(editor: Editor, up: boolean, count1: number): void {
  scrollRedraw(editor, up, count1);
}

/**
 * Neovim's `get_scroll_overlap`: how far `<C-f>` and `<C-b>` scroll, so
 * that two lines stay on the screen, fewer near the ends of the buffer.
 */
function scrollOverlap(editor: Editor, forward: boolean): number {
  const minHeight = height(editor) - 2;
  const bot = botline(editor);
  if (
    (!forward && topline(editor) === 1) ||
    (forward && bot > editor.lineCount)
  )
    return minHeight + 2;
  let lnum = forward ? bot : topline(editor) - 1;
  const next = (): number => {
    lnum += forward ? -1 : 1;
    return plines(editor, lnum);
  };
  const h1 = plines(editor, lnum);
  if (h1 > minHeight) return minHeight + 2;
  const h2 = next();
  if (h2 === MAXCOL || h2 + h1 > minHeight) return minHeight + 2;
  const h3 = next();
  if (h3 === MAXCOL || h3 + h2 > minHeight) return minHeight + 2;
  const h4 = next();
  if (h4 === MAXCOL || h4 + h3 + h2 > minHeight || h3 + h2 + h1 > minHeight)
    return minHeight + 1;
  return minHeight;
}

/**
 * Neovim's `nv_screengo` over lines that do not wrap: move the cursor
 * `dist` lines, stopping at either end of the buffer.
 */
function screengo(editor: Editor, forward: boolean, dist: number): void {
  const w = width(editor);
  const ts = editor.options.tabstop;
  let linelen = lineWidth(editor.text, ts);
  // The last screen column of a line that takes `len` cells.
  const lastCol = (len: number): number =>
    len > w ? (Math.floor((len - w - 1) / w) + 1) * w + w : w;
  const atend = editor.curswant === MAXCOL_COL;
  if (atend) {
    const virtcol = cursorVcol(
      editor.text,
      editor.cursor.col,
      ts,
      editor.inserting,
    );
    editor.curswant = w - 1;
    if (virtcol > editor.curswant)
      editor.curswant +=
        (Math.floor((virtcol - editor.curswant - 1) / w) + 1) * w;
  } else {
    editor.curswant = Math.min(editor.curswant, lastCol(linelen) - 1);
  }
  for (let n = 0; n < dist; n++) {
    if (!forward) {
      if (editor.curswant >= w) {
        editor.curswant -= w;
      } else {
        if (cln(editor) <= 1) break;
        setCln(editor, cln(editor) - 1);
        linelen = lineWidth(editor.text, ts);
        if (linelen > w)
          editor.curswant += (Math.floor((linelen - w - 1) / w) + 1) * w;
      }
    } else if (editor.curswant + w < lastCol(linelen)) {
      editor.curswant += w;
    } else {
      if (cln(editor) >= editor.lineCount) break;
      setCln(editor, cln(editor) + 1);
      editor.curswant %= w;
      linelen = lineWidth(editor.text, ts);
    }
  }
  editor.coladvance(editor.curswant);
  if (editor.cursor.col > 0) {
    // Do not stop on a character that starts on the previous screen row.
    const virtcol = cursorVcol(
      editor.text,
      editor.cursor.col,
      ts,
      editor.inserting,
    );
    const want = editor.curswant;
    if (
      virtcol > want &&
      (want < w ? want > Math.floor(w / 2) : (want - w) % w > Math.floor(w / 2))
    )
      editor.cursor.col = prevCol(editor.text, editor.cursor.col);
  }
  if (atend) editor.curswant = MAXCOL_COL;
}

/**
 * `<C-d>`, `<C-u>` (`half`), `<C-f>` and `<C-b>`: Neovim's `pagescroll`.
 * Returns false, after a beep, when neither the window nor the cursor
 * moved.
 */
export function pageScroll(
  editor: Editor,
  forward: boolean,
  count: number,
  half: boolean,
): boolean {
  const h = height(editor);
  const prevCol = editor.cursor.col;
  const prevCurswant = editor.curswant;
  const prevLnum = cln(editor);
  let nochange = true;
  if (half) {
    if (count) editor.view.scroll = Math.min(h, count);
    let lines = Math.min(h, editor.view.scroll);
    const curscount = lines;
    // Do not scroll past the end of the buffer.
    if (forward && topline(editor) + h + lines > editor.lineCount) {
      let n = plines(editor, topline(editor));
      if (n - lines < h && topline(editor) < editor.lineCount) {
        // Neovim's `plines_m_win`.
        let rows = 0;
        const max = h + lines;
        for (
          let l = topline(editor) + 1;
          l <= editor.lineCount && rows < max;
          l++
        )
          rows += plines(editor, l);
        n += Math.min(max, rows);
      }
      if (n < h + lines) lines = n - h;
    }
    if (lines > 0) {
      const before = topline(editor);
      scrollRedraw(editor, forward, lines);
      nochange = topline(editor) === before;
      setCln(editor, prevLnum);
      editor.cursor.col = prevCol;
      editor.curswant = prevCurswant;
    }
    screengo(editor, forward, curscount);
  } else {
    const lines = count * scrollOverlap(editor, forward);
    const before = topline(editor);
    scrollRedraw(editor, forward, lines);
    nochange = topline(editor) === before;
    if (!nochange) {
      setCln(
        editor,
        Math.max(forward ? topline(editor) : botline(editor) - 1, 1),
      );
    }
  }
  if (so(editor) > 0) cursorCorrect(editor);
  nochange =
    nochange && prevCol === editor.cursor.col && prevLnum === cln(editor);
  if (nochange) {
    editor.beepFlush();
    return false;
  }
  editor.beginlineSol();
  return true;
}

/**
 * `H`, `M` and `L`: Neovim's `nv_scroll`. With an operator the cursor may
 * stay within 'scrolloff' of the window's edge.
 */
export function screenLine(
  editor: Editor,
  command: "H" | "M" | "L",
  count1: number,
  operating: boolean,
): void {
  editor.setPcmark();
  if (command === "L") {
    let lnum = botline(editor) - 1;
    if (count1 - 1 >= lnum) lnum = 1;
    else lnum -= count1 - 1;
    setCln(editor, lnum);
  } else {
    let n: number;
    if (command === "M") {
      let used = 0;
      const half = Math.floor((height(editor) - emptyRows(editor) + 1) / 2);
      for (n = 0; topline(editor) + n < editor.lineCount; n++) {
        if (n > 0 && used >= half) {
          n--;
          break;
        }
        used += plines(editor, topline(editor) + n);
        if (used >= half) break;
      }
      if (n > 0 && used > height(editor)) n--;
    } else {
      n = count1 - 1;
    }
    setCln(editor, Math.min(topline(editor) + n, editor.lineCount));
  }
  if (!operating) cursorCorrect(editor);
  editor.beginlineSol();
}

/** The `z` commands that move the window. */
export const Z_COMMANDS = [
  "zt",
  "zz",
  "zb",
  "z<CR>",
  "z.",
  "z-",
  "z+",
  "z^",
] as const;

export type ZCommand = (typeof Z_COMMANDS)[number];

/**
 * `zt`, `zz`, `zb` and their forms that also go to the first non-blank:
 * Neovim's `nv_zet`. A count is the line to show.
 */
export function zCommand(
  editor: Editor,
  command: ZCommand,
  count0: number,
): void {
  if (count0 !== 0 && count0 !== cln(editor)) {
    editor.setPcmark();
    // The cursor keeps its byte column (`check_cursor_col`).
    const byte = byteLength(editor.text.slice(0, editor.cursor.col));
    setCln(editor, Math.min(count0, editor.lineCount));
    editor.cursor.col = colForByte(editor.text, byte);
    editor.checkCursor();
  }
  switch (command) {
    case "z+":
      if (count0 === 0)
        setCln(editor, Math.min(botline(editor), editor.lineCount));
      editor.beginlineWhite(true);
      scrollCursorTop(editor, 0, true);
      break;
    case "z<CR>":
      editor.beginlineWhite(true);
      scrollCursorTop(editor, 0, true);
      break;
    case "zt":
      scrollCursorTop(editor, 0, true);
      break;
    case "z.":
      editor.beginlineWhite(true);
      scrollCursorHalfway(editor, true, false);
      break;
    case "zz":
      scrollCursorHalfway(editor, true, false);
      break;
    case "z^":
      if (count0 !== 0) {
        scrollCursorBot(editor, 0, true);
        setCln(editor, topline(editor));
      } else {
        setCln(editor, topline(editor) === 1 ? 1 : topline(editor) - 1);
      }
      editor.beginlineWhite(true);
      scrollCursorBot(editor, 0, true);
      break;
    case "z-":
      editor.beginlineWhite(true);
      scrollCursorBot(editor, 0, true);
      break;
    case "zb":
      scrollCursorBot(editor, 0, true);
      break;
  }
}

/** The commands that scroll the window, in normal and Visual mode. */
export function runScroll(
  editor: Editor,
  command: ScrollCommand,
  count0: number,
): void {
  const count1 = Math.max(count0, 1);
  switch (command) {
    case "<C-e>":
    case "<C-y>":
      scrollLines(editor, command === "<C-e>", count1);
      break;
    case "<C-d>":
    case "<C-u>":
      pageScroll(editor, command === "<C-d>", count0, true);
      break;
    case "<C-f>":
    case "<C-b>":
      pageScroll(editor, command === "<C-f>", count1, false);
      break;
    default:
      zCommand(editor, command, count0);
  }
}
