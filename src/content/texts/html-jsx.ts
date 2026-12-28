/** HTML and JSX texts, which have tags. */
import { text, texts } from "./text";

export const HTML_JSX = texts("code", [
  {
    id: "html-signup",
    language: "html",
    lines: text`
<form class="signup" action="/join" method="post">
  <h2>Join the club</h2>
  <label for="name">Name</label>
  <input id="name" name="name" type="text" required>
  <label for="email">Email</label>
  <input id="email" name="email" type="email">
  <p class="note">We send <em>one</em> letter a month.</p>
  <button type="submit">Sign up</button>
</form>
`,
    words: [
      "club / team / choir",
      "month / week / year",
      "one / two / six",
      '"note" / "hint" / "small"',
    ],
    orders: [
      [
        `‹  <label for="name">Name</label>
  <input id="name" name="name" type="text" required>›
‹  <label for="email">Email</label>
  <input id="email" name="email" type="email">›`,
      ],
    ],
  },
  {
    id: "jsx-card",
    language: "jsx",
    lines: text`
export function Card({ title, items, onOpen }) {
  return (
    <section className="card">
      <h3 onClick={() => onOpen(title)}>{title}</h3>
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            <span className="name">{item.name}</span>
            <b>{item.count}</b>
          </li>
        ))}
      </ul>
    </section>
  );
}
`,
    words: [
      'Card "card" / Panel "panel" / Tile "tile"',
      "items item / books book / rows row",
      "title / heading / label",
      "onOpen / onPick / onSelect",
      "count / total / price",
    ],
    orders: [["{ ‹title›, ‹items›, ‹onOpen› }"]],
  },
  {
    id: "html-nav",
    language: "html",
    lines: text`
<nav class="menu" aria-label="Main">
  <a href="/" class="logo">Harbor</a>

  <ul>
    <li><a href="/boats">Boats</a></li>
    <li><a href="/prices">Prices (2025)</a></li>
    <li><a href="/contact">Contact</a></li>
  </ul>

  <button type="button" class="open">Menu</button>
</nav>
`,
    words: [
      "Harbor / Lakeside / Marina",
      "2025 / 2026 / 1999",
      "menu / top / links",
      "open / toggle / show",
    ],
    orders: [
      [
        `    ‹<li><a href="/boats">Boats</a></li>›
    ‹<li><a href="/prices">Prices (2025)</a></li>›
    ‹<li><a href="/contact">Contact</a></li>›`,
      ],
    ],
  },
  {
    id: "html-table",
    language: "html",
    lines: text`
<table>
  <caption>Trains to the coast</caption>
  <tr><th>Leaves</th><th>Arrives</th><th>Price</th></tr>

  <tr><td>07:15</td><td>09:40</td><td>12.50</td></tr>
  <tr><td>10:05</td><td>12:20</td><td>9.75</td></tr>
  <tr><td>16:30</td><td>18:55</td><td>14.00</td></tr>

  <tfoot>
    <tr><td colspan="3">No trains on <em>Sunday</em> (ever).</td></tr>
  </tfoot>
</table>
`,
    words: [
      "Trains trains coast / Buses buses city / Ferries ferries island",
      "Sunday / Monday / Friday",
      "12.50 9.75 14.00 / 8.25 6.50 11.75 / 21.00 18.50 24.25",
    ],
  },
  {
    id: "html-article",
    language: "html",
    lines: text`
<article id="bread">
  <h1>Bread in one day</h1>
  <p>Mix the <b>flour</b> and the <b>water</b>. Wait 30 minutes.</p>

  <h2>Baking</h2>
  <p>
    Heat the oven to <strong>240 degrees</strong>. Bake for
    <strong>35 minutes</strong> (less for rolls).
  </p>

  <p>Read more in <a href="/basics" title="Basics">the basics</a>.</p>
</article>
`,
    words: [
      "30 / 20 / 45",
      "240 35 / 230 40 / 220 50",
      "flour water / yeast milk / rye salt",
      "less / longer / shorter",
    ],
    orders: [["the ‹<b>flour</b>› and the ‹<b>water</b>›"]],
  },
  {
    id: "html-page",
    language: "html",
    lines: text`
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>Field notes</title>
    <link rel="stylesheet" href="/style.css">
  </head>

  <body>
    <h1>Field notes</h1>
    <p>Day 12. Two herons by the pond (one asleep).</p>
    <footer><small>Written by hand</small></footer>
  </body>
</html>
`,
    words: [
      "Field notes / River diary / Garden log",
      "12 Two / 3 Four / 27 Six",
      "herons pond / owls barn / foxes road",
      "asleep / limping / hiding",
    ],
    orders: [
      [
        `    ‹<meta charset="utf-8">›
    ‹<title>Field notes</title>›
    ‹<link rel="stylesheet" href="/style.css">›`,
      ],
    ],
  },
  {
    id: "jsx-counter",
    language: "jsx",
    lines: text`
import { useState } from "react";

export function Counter({ step = 1, limit = 10 }) {
  const [count, setCount] = useState(0);
  const full = count + step > limit;

  return (
    <div className="counter">
      <button onClick={() => setCount(0)}>reset</button>
      <output>{count}</output>
      <button disabled={full} onClick={() => setCount(count + step)}>
        add {step}
      </button>
    </div>
  );
}
`,
    words: [
      'Counter "counter" / Stepper "stepper" / Tally "tally"',
      "count setCount / total setTotal / value setValue",
      "limit 10 / max 25 / most 99",
      "full / done / stuck",
    ],
    orders: [["{ ‹step = 1›, ‹limit = 10› }"]],
  },
  {
    id: "jsx-search",
    language: "jsx",
    lines: text`
export function SearchBox({ query, results, onChange }) {
  return (
    <form role="search">
      <label>
        Find <input value={query} onChange={onChange} maxLength={40} />
      </label>

      {results.length === 0 && <p>Nothing found for "{query}".</p>}
      <ol>
        {results.map(({ id, title }) => (
          <li key={id}><a href={"/items/" + id}>{title}</a></li>
        ))}
      </ol>
    </form>
  );
}
`,
    words: [
      "SearchBox / Finder / Lookup",
      "query / term / words",
      "results / matches / hits",
      "40 / 64 / 100",
      "title / name / topic",
    ],
    orders: [
      ["{ ‹query›, ‹results›, ‹onChange› }"],
      ["‹value={query}› ‹onChange={onChange}› ‹maxLength={40}›"],
    ],
  },
  {
    id: "long-html-recipe",
    language: "html",
    lines: text`
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width">
    <title>Onion soup</title>
    <link rel="stylesheet" href="/kitchen.css">
  </head>

  <body>
    <header class="site">
      <a href="/">The small kitchen</a>
      <nav>
        <a href="/soups">Soups</a>
        <a href="/breads">Breads</a>
        <a href="/about">About</a>
      </nav>
    </header>

    <main>
      <h1>Onion soup</h1>
      <p class="intro">
        A soup for cold evenings. It takes patience, not skill.
        Most of the work is <em>waiting</em>.
      </p>

      <section id="needs">
        <h2>What you need (for 4)</h2>
        <ul>
          <li>6 large onions</li>
          <li>50 g of butter</li>
          <li>1.5 l of stock</li>
          <li>8 slices of old bread</li>
          <li>200 g of cheese, such as <i>gruyere</i></li>
        </ul>
      </section>

      <section id="steps">
        <h2>What to do</h2>
        <ol>
          <li>Slice the onions. Do not chop them.</li>
          <li>
            Cook them in the butter over a <strong>low</strong> heat
            for <strong>45 minutes</strong>. Stir now and then.
          </li>
          <li>Pour in the stock and simmer for 20 minutes.</li>
          <li>
            Lay the bread on top, add the cheese, and grill until it
            bubbles.
          </li>
        </ol>
        <p class="tip">Better the next day, if there is any left.</p>
      </section>

      <figure>
        <img src="/img/soup.jpg" alt="A bowl of soup" width="640">
        <figcaption>Careful, the bowl is hot!</figcaption>
      </figure>
    </main>

    <footer>
      <p>Questions? <a href="mailto:me@example.com">Write to us</a>.</p>
      <p><small>Copyright 2024</small></p>
    </footer>
  </body>
</html>
`,
    words: [
      "Onion onions / Leek leeks / Fennel bulbs",
      "small / little / quiet",
      "evenings / nights / Sundays",
      "6 50 / 4 40 / 5 60",
      "45 / 40 / 55",
      "20 / 25 / 30",
      "2024 / 2025 / 2019",
    ],
    orders: [
      [
        `        ‹<a href="/soups">Soups</a>›
        ‹<a href="/breads">Breads</a>›
        ‹<a href="/about">About</a>›`,
      ],
      [
        `          ‹<li>6 large onions</li>›
          ‹<li>50 g of butter</li>›
          ‹<li>1.5 l of stock</li>›
          ‹<li>8 slices of old bread</li>›`,
      ],
    ],
  },
  {
    id: "long-jsx-board",
    language: "jsx",
    lines: text`
import { useMemo, useState } from "react";

const COLUMNS = ["todo", "doing", "done"];

const START = [
  { id: 1, title: "Paint the fence", column: "todo", days: 2 },
  { id: 2, title: "Fix the gate", column: "doing", days: 1 },
  { id: 3, title: "Buy seeds", column: "done", days: 0 },
];

function Note({ note, onMove, onRemove }) {
  const at = COLUMNS.indexOf(note.column);
  return (
    <li className={note.days > 1 ? "note late" : "note"}>
      <h3>{note.title}</h3>
      <p>
        <b>{note.days}</b> days left
      </p>
      <button disabled={at === 0} onClick={() => onMove(note, at - 1)}>
        back
      </button>
      <button disabled={at === 2} onClick={() => onMove(note, at + 1)}>
        next
      </button>
      <button onClick={() => onRemove(note)}>remove</button>
    </li>
  );
}

export function Board() {
  const [notes, setNotes] = useState(START);
  const [filter, setFilter] = useState("");

  const shown = useMemo(
    () => notes.filter((n) => n.title.toLowerCase().includes(filter)),
    [notes, filter],
  );

  function move(note, to) {
    const moved = { ...note, column: COLUMNS[to] };
    setNotes(notes.map((n) => (n.id === note.id ? moved : n)));
  }

  function remove(note) {
    setNotes(notes.filter((n) => n.id !== note.id));
  }

  return (
    <main className="board">
      <input
        type="search"
        placeholder="Filter the notes"
        value={filter}
        onChange={(event) => setFilter(event.target.value)}
      />
      {COLUMNS.map((column) => (
        <section key={column}>
          <h2>{column}</h2>
          <ul>
            {shown
              .filter((note) => note.column === column)
              .map((note) => (
                <Note
                  key={note.id}
                  note={note}
                  onMove={move}
                  onRemove={remove}
                />
              ))}
          </ul>
        </section>
      ))}
    </main>
  );
}
`,
    words: [
      "Board / Planner / Wall",
      "Paint fence gate / Mend roof door / Clean shed lamp",
      "START / FIRST / SAMPLE",
      "shown / visible / found",
      "seeds / bulbs / nails",
      "moved / changed / updated",
    ],
    orders: [
      [
        `                  ‹key={note.id}›
                  ‹note={note}›
                  ‹onMove={move}›
                  ‹onRemove={remove}›`,
      ],
    ],
  },
]);
