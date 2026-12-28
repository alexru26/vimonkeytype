/** C and C++ texts. */
import { text, texts } from "./text";

export const C_CPP = texts("code", [
  {
    id: "c-reverse",
    language: "c",
    lines: text`
#include <stdio.h>
#include <string.h>

static char *reverse(char *s) {
    for (size_t i = 0, len = strlen(s); i < len / 2; i++) {
        char tmp = s[i];
        s[i] = s[len - 1 - i];
        s[len - 1 - i] = tmp;
    }
    return s;
}

int main(void) {
    char word[] = "stressed";
    puts(reverse(word));
}
`,
    words: [
      'word "stressed" / text "desserts" / name "drawer"',
      "reverse / flip / mirror",
      "tmp / held / swap",
      "len / size / count",
    ],
    orders: [["‹#include <stdio.h>›\n‹#include <string.h>›"]],
  },
  {
    id: "cpp-average",
    language: "cpp",
    lines: text`
#include <numeric>
#include <optional>
#include <vector>

// The mean of the values, or nothing for an empty list.
std::optional<double> average(const std::vector<double>& values) {
    if (values.empty()) return std::nullopt;
    double sum = std::accumulate(values.begin(), values.end(), 0.0);
    return sum / static_cast<double>(values.size());
}

int main() {
    std::vector<double> scores{91.5, 78.0, 88.25};
    auto mean = average(scores);
    return mean ? 0 : 1;
}
`,
    words: [
      "average / mean_of / typical",
      "values / samples / numbers",
      "scores / marks / grades",
      "91.5 78.0 88.25 / 12.5 40.0 7.75 / 3.25 9.5 6.0",
      "sum / total / acc",
    ],
    orders: [
      ["‹#include <numeric>›\n‹#include <optional>›\n‹#include <vector>›"],
      ["{‹91.5›, ‹78.0›, ‹88.25›}"],
    ],
  },
  {
    id: "c-list",
    language: "c",
    lines: text`
#include <stdlib.h>

struct node {
    int value;
    struct node *next;
};

/* Adds one in front; returns the new head, or NULL without memory. */
struct node *push(struct node *head, int value) {
    struct node *fresh = malloc(sizeof(*fresh));
    if (fresh == NULL) return NULL;
    fresh->value = value;
    fresh->next = head;
    return fresh;
}
`,
    words: [
      "node / link / cell",
      "value / number / data",
      "fresh / added / first",
      "push / prepend / add_front",
    ],
    orders: [
      ["    ‹int value;›\n    ‹struct node *next;›"],
      ["    ‹fresh->value = value;›\n    ‹fresh->next = head;›"],
    ],
  },
  {
    id: "c-histogram",
    language: "c",
    lines: text`
#include <ctype.h>
#include <stdio.h>

int main(void) {
    int counts[26] = {0};
    int c;
    while ((c = getchar()) != EOF) {
        if (isalpha(c)) counts[tolower(c) - 'a']++;
    }
    for (int i = 0; i < 26; i++) {
        if (counts[i] > 0) printf("%c %d\n", 'a' + i, counts[i]);
    }
    return 0;
}
`,
    words: ["counts / seen / totals", "i / at / pos"],
    orders: [
      ["‹#include <ctype.h>›\n‹#include <stdio.h>›"],
      ["    ‹int counts[26] = {0};›\n    ‹int c;›"],
    ],
  },
  {
    id: "c-clamp",
    language: "c",
    lines: text`
#define MIN_SPEED 0
#define MAX_SPEED 120

static int clamp(int value, int low, int high) {
    if (value < low) return low;
    if (value > high) return high;
    return value;
}

/* The speed after a push on the pedal, but never over the top. */
int next_speed(int speed, int pedal) {
    int wanted = speed + pedal * 3 - speed / 10;
    return clamp(wanted, MIN_SPEED, MAX_SPEED);
}
`,
    words: [
      "clamp / limit / within",
      "MIN_SPEED MAX_SPEED 120 / SLOWEST FASTEST 90 / LOWEST HIGHEST 240",
      "wanted / target / planned",
      "value / number / given",
      "3 10 / 4 12 / 2 25",
    ],
    orders: [
      ["‹#define MIN_SPEED 0›\n‹#define MAX_SPEED 120›"],
      [
        "(int value, ‹int low›, ‹int high›)",
        "(wanted, ‹MIN_SPEED›, ‹MAX_SPEED›)",
      ],
      [
        "    ‹if (value < low) return low;›\n    ‹if (value > high) return high;›",
      ],
    ],
  },
  {
    id: "c-search",
    language: "c",
    lines: text`
#include <stddef.h>

/* Finds key in a sorted array; returns its index, or -1. */
long find(const int *items, size_t count, int key) {
    size_t low = 0, high = count;
    while (low < high) {
        size_t middle = low + (high - low) / 2;
        if (items[middle] == key) return (long)middle;
        if (items[middle] < key)
            low = middle + 1;
        else
            high = middle;
    }
    return -1;
}
`,
    words: [
      "find / search / index_of",
      "low high / left right / from to",
      "items / values / numbers",
      "middle / half / probe",
      "key / wanted / goal",
    ],
    orders: [["size_t ‹low = 0›, ‹high = count›;"]],
  },
  {
    id: "cpp-inventory",
    language: "cpp",
    lines: text`
#include <map>
#include <string>

class Inventory {
public:
    void add(const std::string& name, int n) { stock_[name] += n; }

    bool take(const std::string& name) {
        auto found = stock_.find(name);
        if (found == stock_.end() || found->second == 0) return false;
        return found->second-- > 0;
    }

private:
    std::map<std::string, int> stock_{{"rope", 2}, {"lamp", 5}};
};
`,
    words: [
      "Inventory stock_ / Backpack items_ / Shelf goods_",
      '"rope" 2 "lamp" 5 / "bolt" 40 "nut" 60 / "tent" 1 "mug" 4',
      "add take / put remove / store use",
      "found / match / entry",
    ],
    orders: [
      ["‹#include <map>›\n‹#include <string>›"],
      [`{‹{"rope", 2}›, ‹{"lamp", 5}›}`],
    ],
  },
  {
    id: "cpp-sort",
    language: "cpp",
    lines: text`
#include <algorithm>
#include <string>
#include <vector>

struct Player {
    std::string name;
    int score = 0;
};

// Best score first, and by name among equals.
void rank(std::vector<Player>& players) {
    std::ranges::sort(players, [](const Player& a, const Player& b) {
        return a.score != b.score ? a.score > b.score : a.name < b.name;
    });
}
`,
    words: [
      "Player players / Runner runners / Team teams",
      "score / wins / goals",
      "rank / order / sort_all",
      "name / city / nick",
    ],
    orders: [
      ["‹#include <algorithm>›\n‹#include <string>›\n‹#include <vector>›"],
      ["    ‹std::string name;›\n    ‹int score = 0;›"],
    ],
  },
  {
    id: "cpp-unique",
    language: "cpp",
    lines: text`
#include <iostream>
#include <memory>

struct Engine {
    int power = 90;
    ~Engine() { std::cout << "engine off\n"; }
};

int main() {
    auto engine = std::make_unique<Engine>();
    engine->power += 25;
    std::cout << "power: " << engine->power << '\n';
    auto other = std::move(engine);
    return other && !engine ? 0 : 1;
}
`,
    words: [
      "Engine engine / Motor motor / Pump pump",
      "power 90 25 / speed 60 15 / torque 200 50",
      "other / owner / second",
    ],
    orders: [["‹#include <iostream>›\n‹#include <memory>›"]],
  },
  {
    id: "cpp-point",
    language: "cpp",
    lines: text`
#include <cmath>

template <typename T>
struct Point {
    T x{}, y{};

    Point operator+(const Point& other) const {
        return {x + other.x, y + other.y};
    }
    double length() const { return std::hypot(x, y); }
};

int main() {
    Point<double> a{3.0, 4.0}, b{1.5, -2.5};
    return (a + b).length() < 10 ? 0 : 1;
}
`,
    words: [
      "Point / Vec / Offset",
      "other / that / rhs",
      "length / size / norm",
      "3.0 4.0 / 6.0 8.0 / 0.5 1.2",
      "1.5 -2.5 / 2.5 -0.5 / 7.0 -3.5",
    ],
    orders: [["‹a{3.0, 4.0}›, ‹b{1.5, -2.5}›"]],
  },
  {
    id: "long-c-config",
    language: "c",
    lines: text`
/* Reads settings written as "name = value", one on each line. */

#include <ctype.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define MAX_LINE 256
#define MAX_NAME 32

struct settings {
    char host[MAX_NAME];
    int port;
    int retries;
    double timeout;
};

static const struct settings defaults = {
    .host = "localhost",
    .port = 8080,
    .retries = 3,
    .timeout = 2.5,
};

/* Cuts the blanks off both ends of a string, in place. */
static char *trim(char *s)
{
    while (isspace((unsigned char)*s))
        s++;
    char *end = s + strlen(s);
    while (end > s && isspace((unsigned char)end[-1]))
        end--;
    *end = '\0';
    return s;
}

/* Sets one value; returns 0 for a name it does not know. */
static int apply(struct settings *out, char *name, char *value)
{
    if (strcmp(name, "host") == 0)
        snprintf(out->host, sizeof(out->host), "%s", value);
    else if (strcmp(name, "port") == 0)
        out->port = atoi(value);
    else if (strcmp(name, "retries") == 0)
        out->retries = atoi(value);
    else if (strcmp(name, "timeout") == 0)
        out->timeout = strtod(value, NULL);
    else
        return 0;
    return 1;
}

int read_settings(const char *path, struct settings *out)
{
    char line[MAX_LINE];
    int number = 0;
    FILE *file = fopen(path, "r");

    *out = defaults;
    if (file == NULL)
        return -1;
    while (fgets(line, sizeof(line), file) != NULL) {
        number++;
        char *name = trim(line);
        if (*name == '\0' || *name == '#')
            continue;
        char *equals = strchr(name, '=');
        if (equals == NULL) {
            fprintf(stderr, "%s:%d: no value\n", path, number);
            continue;
        }
        *equals = '\0';
        if (!apply(out, trim(name), trim(equals + 1)))
            fprintf(stderr, "%s:%d: unknown name\n", path, number);
    }
    fclose(file);
    return number;
}
`,
    words: [
      "settings read_settings / options read_options / config read_config",
      "8080 3 2.5 / 5432 5 1.5 / 6379 2 0.5",
      "MAX_LINE 256 / LINE_SIZE 512 / BUFFER 128",
      "trim / strip / tidy",
      "apply / assign / store",
      "equals / sign / split",
    ],
    orders: [
      [
        `‹#include <ctype.h>›
‹#include <stdio.h>›
‹#include <stdlib.h>›
‹#include <string.h>›`,
      ],
      ["‹#define MAX_LINE 256›\n‹#define MAX_NAME 32›"],
      [
        `    ‹char host[MAX_NAME];›
    ‹int port;›
    ‹int retries;›
    ‹double timeout;›`,
        `    ‹.host = "localhost"›,
    ‹.port = 8080›,
    ‹.retries = 3›,
    ‹.timeout = 2.5›,`,
      ],
    ],
  },
  {
    id: "long-cpp-matrix",
    language: "cpp",
    lines: text`
// A matrix of numbers, with the few operations a small game needs.

#include <cstddef>
#include <initializer_list>
#include <iostream>
#include <stdexcept>
#include <vector>

class Matrix {
public:
    Matrix(std::size_t rows, std::size_t cols, double fill = 0.0)
        : rows_(rows), cols_(cols), cells_(rows * cols, fill) {}

    static Matrix identity(std::size_t size) {
        Matrix result(size, size);
        for (std::size_t i = 0; i < size; ++i) result.at(i, i) = 1.0;
        return result;
    }

    std::size_t rows() const { return rows_; }
    std::size_t cols() const { return cols_; }

    double& at(std::size_t row, std::size_t col) {
        return cells_[index(row, col)];
    }
    double at(std::size_t row, std::size_t col) const {
        return cells_[index(row, col)];
    }

    Matrix transposed() const {
        Matrix result(cols_, rows_);
        for (std::size_t r = 0; r < rows_; ++r) {
            for (std::size_t c = 0; c < cols_; ++c) {
                result.at(c, r) = at(r, c);
            }
        }
        return result;
    }

    Matrix operator*(const Matrix& other) const {
        if (cols_ != other.rows_) {
            throw std::invalid_argument("sizes do not match");
        }
        Matrix result(rows_, other.cols_);
        for (std::size_t r = 0; r < rows_; ++r) {
            for (std::size_t c = 0; c < other.cols_; ++c) {
                double sum = 0.0;
                for (std::size_t i = 0; i < cols_; ++i) {
                    sum += at(r, i) * other.at(i, c);
                }
                result.at(r, c) = sum;
            }
        }
        return result;
    }

private:
    std::size_t index(std::size_t row, std::size_t col) const {
        if (row >= rows_ || col >= cols_) {
            throw std::out_of_range("no such cell");
        }
        return row * cols_ + col;
    }

    std::size_t rows_;
    std::size_t cols_;
    std::vector<double> cells_;
};

std::ostream& operator<<(std::ostream& out, const Matrix& matrix) {
    for (std::size_t r = 0; r < matrix.rows(); ++r) {
        for (std::size_t c = 0; c < matrix.cols(); ++c) {
            out << (c == 0 ? "" : " ") << matrix.at(r, c);
        }
        out << '\n';
    }
    return out;
}

int main() {
    Matrix turn(2, 2);
    turn.at(0, 1) = -1.0;
    turn.at(1, 0) = 1.0;
    std::cout << turn * turn << turn.transposed();
}
`,
    words: [
      "Matrix matrix / Grid grid / Table table",
      "result / answer / made",
      "cells_ / values_ / data_",
      "transposed / flipped / mirrored",
      "turn / spin / quarter",
      "sum / total / acc",
    ],
    orders: [
      [
        `‹#include <cstddef>›
‹#include <initializer_list>›
‹#include <iostream>›
‹#include <stdexcept>›
‹#include <vector>›`,
      ],
      ["‹row >= rows_› || ‹col >= cols_›"],
    ],
  },
  {
    id: "long-c-ring",
    language: "c",
    lines: text`
/* A fixed-size ring buffer of bytes, for a serial port driver. */

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <string.h>

#define RING_SIZE 256

struct ring {
    uint8_t data[RING_SIZE];
    size_t head; /* next slot to write */
    size_t tail; /* next slot to read */
    size_t count;
};

void ring_init(struct ring *r)
{
    memset(r, 0, sizeof(*r));
}

bool ring_empty(const struct ring *r)
{
    return r->count == 0;
}

bool ring_full(const struct ring *r)
{
    return r->count == RING_SIZE;
}

size_t ring_space(const struct ring *r)
{
    return RING_SIZE - r->count;
}

bool ring_put(struct ring *r, uint8_t byte)
{
    if (ring_full(r))
        return false;
    r->data[r->head] = byte;
    r->head = (r->head + 1) % RING_SIZE;
    r->count++;
    return true;
}

bool ring_get(struct ring *r, uint8_t *byte)
{
    if (ring_empty(r))
        return false;
    *byte = r->data[r->tail];
    r->tail = (r->tail + 1) % RING_SIZE;
    r->count--;
    return true;
}

/* Copies up to len bytes out; returns how many were copied. */
size_t ring_read(struct ring *r, uint8_t *out, size_t len)
{
    size_t n = 0;
    while (n < len && ring_get(r, &out[n]))
        n++;
    return n;
}

/* Copies bytes in until the ring is full; returns how many fit. */
size_t ring_write(struct ring *r, const uint8_t *in, size_t len)
{
    size_t n = 0;
    while (n < len && ring_put(r, in[n]))
        n++;
    return n;
}

/* Looks at the next byte without taking it. */
bool ring_peek(const struct ring *r, uint8_t *byte)
{
    if (ring_empty(r))
        return false;
    *byte = r->data[r->tail];
    return true;
}
`,
    words: [
      "ring ring_init ring_empty ring_full ring_space ring_put ring_get ring_read ring_write ring_peek / fifo fifo_init fifo_empty fifo_full fifo_space fifo_put fifo_get fifo_read fifo_write fifo_peek",
      "RING_SIZE 256 / BUF_SIZE 128 / CAPACITY 512",
      "byte / octet / value",
      "serial / printer / network",
    ],
    orders: [
      [
        `‹#include <stdbool.h>›
‹#include <stddef.h>›
‹#include <stdint.h>›
‹#include <string.h>›`,
      ],
    ],
  },
]);
