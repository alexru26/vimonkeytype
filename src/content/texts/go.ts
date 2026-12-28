/** Go texts, indented with spaces as every text is. */
import { text, texts } from "./text";

export const GO = texts("code", [
  {
    id: "go-wordcount",
    language: "go",
    lines: text`
package main

import (
    "fmt"
    "strings"
)

func main() {
    text := "the tide comes in and the tide goes out"
    counts := make(map[string]int)
    for _, word := range strings.Fields(text) {
        counts[word]++
    }
    fmt.Println(len(counts), counts["tide"])
}
`,
    words: [
      'tide "tide" / moon "moon" / wind "wind"',
      "counts / seen / tally",
      "text / line / source",
      "word / token / part",
    ],
  },
  {
    id: "go-stack",
    language: "go",
    lines: text`
package stack

// Stack gives back what was put on it, newest first.
type Stack[T any] struct{ items []T }

func (s *Stack[T]) Push(item T) { s.items = append(s.items, item) }

func (s *Stack[T]) Pop() (item T, ok bool) {
    last := len(s.items) - 1
    if last < 0 {
        return item, false
    }
    item, s.items = s.items[last], s.items[:last]
    return item, true
}
`,
    words: [
      "stack Stack / pile Pile / tower Tower",
      "item items / value values / thing things",
      "Push Pop / Add Take / Put Remove",
      "last / top / end",
    ],
  },
  {
    id: "go-server",
    language: "go",
    lines: text`
package main

import (
    "fmt"
    "log"
    "net/http"
)

func hello(w http.ResponseWriter, r *http.Request) {
    fmt.Fprintf(w, "Hello, %s!", r.URL.Query().Get("name"))
}

func main() {
    http.HandleFunc("/hello", hello)
    log.Fatal(http.ListenAndServe(":8080", nil))
}
`,
    words: [
      'hello Hello "/hello" / greet Greetings "/greet" / wave Hi "/wave"',
      '":8080" / ":3000" / ":9000"',
      '"name" / "user" / "guest"',
    ],
  },
  {
    id: "go-errors",
    language: "go",
    lines: text`
package config

import (
    "fmt"
    "strconv"
)

// ParsePort reads a port number, which must be from 1 to 65535.
func ParsePort(s string) (int, error) {
    port, err := strconv.Atoi(s)
    if err != nil || port < 1 || port > 65535 {
        return 0, fmt.Errorf("bad port %q (%w)", s, err)
    }
    return port, nil
}
`,
    words: [
      "config / settings / options",
      "ParsePort port / ReadPort given / PortFrom value",
      "bad / wrong / invalid",
    ],
    orders: [["‹err != nil› || ‹port < 1› || ‹port > 65535›"]],
  },
  {
    id: "go-workers",
    language: "go",
    lines: text`
package pool

import "sync"

// Run calls work on every job, with a few workers side by side.
func Run(jobs <-chan int, workers int, work func(int)) {
    var wg sync.WaitGroup
    for i := 0; i < workers; i++ {
        wg.Go(func() {
            for job := range jobs {
                work(job)
            }
        })
    }
    wg.Wait()
}
`,
    words: [
      "job jobs / task tasks / page pages",
      "work / handle / visit",
      "Run / Process / Drain",
      "wg / group / all",
    ],
    orders: [["‹workers int›, ‹work func(int)›"]],
  },
  {
    id: "go-shapes",
    language: "go",
    lines: text`
package shape

import "math"

type Shape interface{ Area() float64 }

type Circle struct{ Radius float64 }
type Rect struct{ Width, Height float64 }

func (c Circle) Area() float64 { return math.Pi * c.Radius * c.Radius }
func (r Rect) Area() float64   { return r.Width * r.Height }

// Larger returns the one of two shapes that covers more.
func Larger(a, b Shape) Shape {
    return map[bool]Shape{true: a, false: b}[a.Area() >= b.Area()]
}
`,
    words: [
      "Larger / Bigger / Widest",
      "Area / Size / Room",
      "covers / takes / fills",
    ],
    orders: [
      [
        `‹type Circle struct{ Radius float64 }›
‹type Rect struct{ Width, Height float64 }›`,
      ],
      ["‹r.Width› * ‹r.Height›"],
    ],
  },
  {
    id: "go-table-test",
    language: "go",
    lines: text`
package calc

import "testing"

func double(n int) int { return n * 2 }

func TestDouble(t *testing.T) {
    tests := map[string][2]int{
        "zero": {0, 0}, "small": {4, 8}, "negative": {-3, -6},
    }
    for name, tt := range tests {
        if got := double(tt[0]); got != tt[1] {
            t.Errorf("%s: got %d, want %d", name, got, tt[1])
        }
    }
}
`,
    words: [
      "tests / cases / table",
      "4 8 / 21 42 / 50 100",
      "-3 -6 / -7 -14 / -10 -20",
      '"small" / "plain" / "usual"',
    ],
    orders: [[`‹"zero": {0, 0}›, ‹"small": {4, 8}›, ‹"negative": {-3, -6}›`]],
  },
  {
    id: "go-reverse",
    language: "go",
    lines: text`
package main

import (
    "fmt"
    "os"
    "slices"
)

// Prints the arguments in reverse, with the first 2 left out.
func main() {
    args := os.Args[1:]
    slices.Reverse(args)
    for i, arg := range args[:max(0, len(args)-2)] {
        fmt.Printf("%d: %s\n", i+1, arg)
    }
}
`,
    words: ["args arg / words word / names name", "2 / 3 / 5"],
  },
  {
    id: "long-go-links",
    language: "go",
    lines: text`
// Command links checks that the pages in a list can still be reached.
package main

import (
    "bufio"
    "flag"
    "fmt"
    "net/http"
    "os"
    "strings"
    "time"
)

type result struct {
    url    string
    status int
    err    error
    took   time.Duration
}

func (r result) ok() bool {
    return r.err == nil && r.status < 400
}

func (r result) String() string {
    if r.err != nil {
        return fmt.Sprintf("FAIL %s: %v", r.url, r.err)
    }
    return fmt.Sprintf("%4d %s (%s)", r.status, r.url, r.took)
}

// readURLs returns the lines of a file that are not blank or comments.
func readURLs(path string) ([]string, error) {
    file, err := os.Open(path)
    if err != nil {
        return nil, err
    }
    defer file.Close()

    var urls []string
    scanner := bufio.NewScanner(file)
    for scanner.Scan() {
        line := strings.TrimSpace(scanner.Text())
        if line == "" || strings.HasPrefix(line, "#") {
            continue
        }
        urls = append(urls, line)
    }
    return urls, scanner.Err()
}

func check(client *http.Client, url string, out chan<- result) {
    start := time.Now()
    response, err := client.Head(url)
    r := result{url: url, err: err, took: time.Since(start)}
    if err == nil {
        response.Body.Close()
        r.status = response.StatusCode
    }
    out <- r
}

func main() {
    path := flag.String("file", "links.txt", "the list of pages")
    wait := flag.Duration("wait", 10*time.Second, "time for each page")
    flag.Parse()

    urls, err := readURLs(*path)
    if err != nil {
        fmt.Fprintln(os.Stderr, "links:", err)
        os.Exit(2)
    }

    client := &http.Client{Timeout: *wait}
    out := make(chan result)
    for _, url := range urls {
        go check(client, url, out)
    }

    failed := 0
    for range urls {
        r := <-out
        fmt.Println(r)
        if !r.ok() {
            failed++
        }
    }
    if failed > 0 {
        os.Exit(1)
    }
}
`,
    words: [
      "result / answer / report",
      "readURLs / loadList / fromFile",
      "failed / broken / missed",
      '"wait" 10 / "limit" 5 / "max" 30',
      "out / results / found",
      "check / visit / probe",
    ],
    orders: [[`‹line == ""› || ‹strings.HasPrefix(line, "#")›`]],
  },
  {
    id: "long-go-cache",
    language: "go",
    lines: text`
// Package cache keeps recently used values and drops the oldest ones
// once it holds too many.
package cache

import (
    "container/list"
    "sync"
)

type entry struct {
    key   string
    value []byte
}

// LRU is a least recently used cache, safe to use from many goroutines.
type LRU struct {
    mu       sync.Mutex
    capacity int
    order    *list.List
    items    map[string]*list.Element
    hits     int
    misses   int
}

// New makes a cache that holds at most capacity values.
func New(capacity int) *LRU {
    return &LRU{
        capacity: capacity,
        order:    list.New(),
        items:    make(map[string]*list.Element),
    }
}

// Get returns the value for key, and whether it was there.
func (c *LRU) Get(key string) ([]byte, bool) {
    c.mu.Lock()
    defer c.mu.Unlock()
    el, ok := c.items[key]
    if !ok {
        c.misses++
        return nil, false
    }
    c.hits++
    c.order.MoveToFront(el)
    return el.Value.(*entry).value, true
}

// Put stores value under key, dropping the oldest value when full.
func (c *LRU) Put(key string, value []byte) {
    c.mu.Lock()
    defer c.mu.Unlock()
    if el, ok := c.items[key]; ok {
        el.Value.(*entry).value = value
        c.order.MoveToFront(el)
        return
    }
    c.items[key] = c.order.PushFront(&entry{key, value})
    if c.order.Len() > c.capacity {
        oldest := c.order.Back()
        c.order.Remove(oldest)
        delete(c.items, oldest.Value.(*entry).key)
    }
}

// Stats reports how many lookups found a value and how many did not.
func (c *LRU) Stats() (hits, misses int) {
    c.mu.Lock()
    defer c.mu.Unlock()
    return c.hits, c.misses
}
`,
    words: [
      "el / node / elem",
      "oldest / last / stale",
      "Put stores / Set writes / Add saves",
      "Stats / Counts / Totals",
    ],
  },
]);
