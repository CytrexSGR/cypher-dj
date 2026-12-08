#!/usr/bin/env python3
"""Remove the CYPHERDJ_MUTATION_* conditionals from C++ sources (unifdef -U semantics, every switch undefined).

The error-case scaffold of the kern used one preprocessor switch per mutation program. With the programs gone the
switches are dead branches. This tool rewrites a file as the preprocessor would see it with all those switches
undefined, and leaves everything else (other switch families, comments, blank lines, code) byte for byte as it was.

Rules, for a switch M of the family (prefix `CYPHERDJ_MUTATION_`):
  #ifdef M / #if defined(M)        the block disappears with its directives; the #else body stays
  #ifndef M / #if !defined(M)      the body stays; the #else body disappears
  #elif defined(M)                 the branch disappears (also when a branch before it was taken)
  compound expressions             a term with M becomes false (defined) or true (!defined); `||` and `&&` are
                                   simplified, the remaining terms stay: `A || defined(M)` -> `A`
  #if M / #elif OTHER / #else      the first surviving #elif becomes the #if, a later #else stays

An expression the tool cannot evaluate (a switch inside `!( ... )`, a directive continued with a backslash, an `#elif`
with a switch in a chain that does not start with one) stops the run with an error instead of guessing.

usage: entmutiere.py [--check] [--keep NAME]... [--skip SUBSTRING]... PATH...
  PATH      a file or a directory (searched for *.cpp *.h *.inc, directories named build* are not entered)
  --check   change nothing, print the files that would change, exit 1 if there are any
  --keep    leave the switch NAME alone, in addition to the built-in list KEEP (repeatable)
  --skip    ignore files whose path contains SUBSTRING (repeatable)
Prints one line per changed file and the number of removed lines in total."""
import os
import re
import sys

FAMILY = r'CYPHERDJ_MUTATION_[A-Z0-9_]+'
DIRECTIVE = re.compile(r'^\s*#\s*(ifdef|ifndef|if|elif|else|endif)\b(.*)$')
SUFFIXES = ('.cpp', '.h', '.inc')
# Switches that are not error cases but a variant a gate target builds on purpose; removing them would change that target:
#   CYPHERDJ_MUTATION_RING_RELAXED  option of the TSan probe of the command ring (spsc_ring.h)
#   CYPHERDJ_MUTATION_OHNE_LIMITER  defined by test_mixer and kern_limiter_fassung_ohne (the mixer without its master limiter)
KEEP = ('CYPHERDJ_MUTATION_RING_RELAXED', 'CYPHERDJ_MUTATION_OHNE_LIMITER')


class Unhandled(Exception):
    pass


def _split_top(expr, op):
    """Split at an operator that sits outside every parenthesis."""
    parts, depth, cur, i = [], 0, '', 0
    while i < len(expr):
        c = expr[i]
        if c == '(':
            depth += 1
        elif c == ')':
            depth -= 1
        if depth == 0 and expr.startswith(op, i):
            parts.append(cur)
            cur = ''
            i += len(op)
            continue
        cur += c
        i += 1
    parts.append(cur)
    return parts


def _balanced(text):
    depth = 0
    for c in text:
        depth += c == '('
        depth -= c == ')'
        if depth < 0:
            return False
    return depth == 0


class Switches:
    """The switches to remove: the family pattern minus the names that are kept."""

    def __init__(self, keep=()):
        self.keep = set(keep)
        self.name = re.compile(FAMILY)

    def mentions(self, text):
        return any(m.group(0) not in self.keep for m in self.name.finditer(text))

    def _is(self, name):
        return self.name.fullmatch(name) is not None and name not in self.keep

    def evaluate(self, expr):
        """(True|False, None) when the expression is decided, (None, text) with the simplified rest otherwise."""
        expr = expr.strip()
        while expr.startswith('(') and expr.endswith(')') and _balanced(expr[1:-1]):
            expr = expr[1:-1].strip()
        terms = _split_top(expr, '||')
        if len(terms) > 1:
            res = [self.evaluate(t) for t in terms]
            if any(r[0] is True for r in res):
                return True, None
            keep = [r[1] for r in res if r[0] is None]
            return (None, ' || '.join(keep)) if keep else (False, None)
        terms = _split_top(expr, '&&')
        if len(terms) > 1:
            res = [self.evaluate(t) for t in terms]
            if any(r[0] is False for r in res):
                return False, None
            keep = [r[1] for r in res if r[0] is None]
            if not keep:
                return True, None
            # an inner `||` result must keep its parentheses inside an `&&`
            keep = ['(' + k + ')' if len(_split_top(k, '||')) > 1 else k for k in keep]
            return None, ' && '.join(keep)
        m = re.fullmatch(r'defined\s*\(?\s*(\w+)\s*\)?', expr)
        if m and self._is(m.group(1)):
            return False, None
        m = re.fullmatch(r'!\s*defined\s*\(?\s*(\w+)\s*\)?', expr)
        if m and self._is(m.group(1)):
            return True, None
        if self.mentions(expr):
            raise Unhandled('cannot evaluate: ' + expr)
        return None, expr

    def condition(self, kind, rest):
        """Decision of one #if-like directive: (None, None) untouched, (True|False, None) decided, (None, expr) rewritten."""
        text = re.split(r'//|/\*', rest)[0].strip()
        if not self.mentions(text):
            return None, None
        if kind in ('ifdef', 'ifndef'):
            if not self._is(text):
                raise Unhandled('cannot evaluate: #%s %s' % (kind, text))
            return (kind == 'ifndef'), None
        return self.evaluate(text)


def transform(lines, switches):
    """Rewrite the lines of one file. Returns (new lines, number of removed lines)."""
    out, stack, removed = [], [], 0
    # frame: mut = the chain is decided by a removed switch; emit = the current branch is kept; taken = a branch was kept

    def alive(frames):
        return all(f['emit'] for f in frames)

    def trailer(rest):
        m = re.search(r'(//.*|/\*.*)$', rest)
        return ' ' + m.group(1) if m else ''

    for number, line in enumerate(lines, 1):
        m = DIRECTIVE.match(line)
        if not m:
            if alive(stack):
                out.append(line)
            else:
                removed += 1
            continue
        kind, rest = m.groups()
        if switches.mentions(line) and line.rstrip().endswith('\\'):
            raise Unhandled('line %d: switch in a directive continued with a backslash' % number)
        parent_alive = alive(stack)
        try:
            if kind in ('if', 'ifdef', 'ifndef'):
                value, expr = switches.condition(kind, rest)
                if value is None:
                    stack.append(dict(mut=False, emit=True, taken=False))
                    if parent_alive:
                        out.append(line if expr is None else '#if ' + expr + trailer(rest))
                    else:
                        removed += 1
                else:
                    stack.append(dict(mut=True, emit=value, taken=value))
                    removed += 1
            elif kind == 'elif':
                f = stack[-1]
                value, expr = switches.condition('if', rest)
                if not f['mut']:
                    if value is not None:
                        raise Unhandled('line %d: switch in an #elif of a chain without one' % number)
                    if parent_alive:
                        out.append(line if expr is None else '#elif ' + expr + trailer(rest))
                    else:
                        removed += 1
                elif f['taken'] or value is False:
                    f['emit'] = False
                    removed += 1
                elif value is True:
                    f['emit'] = f['taken'] = True
                    removed += 1
                else:
                    # a condition without a switch after dropped branches: the chain starts again with #if
                    if alive(stack[:-1]):
                        out.append('#if ' + (expr if expr is not None else rest.strip()))
                    else:
                        removed += 1
                    f.update(mut=False, emit=True, taken=False)
            elif kind == 'else':
                f = stack[-1]
                if not f['mut']:
                    if parent_alive:
                        out.append(line)
                    else:
                        removed += 1
                else:
                    f['emit'] = not f['taken']
                    f['taken'] = True
                    removed += 1
            else:
                f = stack.pop()
                if not f['mut'] and alive(stack):
                    out.append(line)
                else:
                    removed += 1
        except Unhandled as err:
            raise Unhandled('line %d: %s' % (number, err))
    if stack:
        raise Unhandled('unbalanced conditional directives')
    return out, removed


def transform_text(text, switches):
    lines, removed = transform(text.split('\n'), switches)
    return '\n'.join(lines), removed


def collect(paths, skip=()):
    files = []
    for path in paths:
        if os.path.isdir(path):
            for root, dirs, names in os.walk(path):
                dirs[:] = sorted(d for d in dirs if not d.startswith('build'))
                files += [os.path.join(root, n) for n in sorted(names) if n.endswith(SUFFIXES)]
        else:
            files.append(path)
    return [f for f in files if not any(s in f for s in skip)]


def main(argv):
    check, keep, skip, paths = False, [], [], []
    args = iter(argv)
    for a in args:
        if a == '--check':
            check = True
        elif a == '--keep':
            keep.append(next(args))
        elif a == '--skip':
            skip.append(next(args))
        elif a.startswith('-'):
            print(__doc__.split('usage:')[1].split('\n')[0], file=sys.stderr)
            return 2
        else:
            paths.append(a)
    if not paths:
        print('usage: entmutiere.py [--check] [--keep NAME]... [--skip SUBSTRING]... PATH...', file=sys.stderr)
        return 2
    switches = Switches(list(KEEP) + keep)
    changed, total = 0, 0
    for f in collect(paths, skip):
        with open(f, encoding='utf-8', errors='surrogateescape', newline='') as fh:
            text = fh.read()
        if not switches.mentions(text):
            continue
        try:
            new, removed = transform_text(text, switches)
        except Unhandled as err:
            print('%s: %s' % (f, err), file=sys.stderr)
            return 3
        if new == text:
            continue
        changed += 1
        total += removed
        print('%s: %d lines removed' % (f, removed))
        if not check:
            with open(f, 'w', encoding='utf-8', errors='surrogateescape', newline='') as fh:
                fh.write(new)
    print('%d files, %d lines removed' % (changed, total))
    return 1 if check and changed else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
