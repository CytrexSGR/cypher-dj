#!/usr/bin/env python3
"""Remove the mutation programs from a CMakeLists.txt of the kern (the CMake side of entmutiere.py).

A command is a mutation command when the name it creates or configures contains "mutation" (case-insensitive): the first
argument of the target_* commands, add_executable and add_library, the NAME of add_test, the names of set_tests_properties
(a name list loses only its mutation names), and the first argument of a helper call (test_mutation, kern_mutation, kern_mut_exe,
test_bk_attrappe, ...). The TSan/ASan gate helpers rack_tsan_gate and aufnahme_handoff_gate are removed with every call. Calls
of a helper whose first argument does not mention mutation stay: those are gate tests built through the same helper.

After the commands: a block (foreach, if) whose remaining children are only inert bookkeeping (string, list, set, ...) goes with
its header; a foreach list loses its mutation names; a function that no remaining command calls and that is on HELPERS goes;
the comment lines directly above a removed statement go; runs of blank lines collapse. Variables that only removed commands used
are reported (not removed): `orphan: NAME`.

usage: entmutiere_cmake.py [--check] FILE...    (--check: change nothing, exit 1 if the file would change)"""
import re
import sys

BLOCKS = {'if': 'endif', 'foreach': 'endforeach', 'function': 'endfunction', 'macro': 'endmacro', 'while': 'endwhile'}
CLOSERS = set(BLOCKS.values())
HELPERS = {'test_mutation', 'kern_mutation', 'deck_geplant_mutation', 'deck_keylock_mutation', 'box_keylock_mutation',
           'kern_keylock_faeden_mutation', 'bk_lader_mutation', 'kit_lader_mutation', 'rack_tsan_gate', 'aufnahme_handoff_gate'}
CALLS = HELPERS | {'test_bk_attrappe', 'deck_geplant_pruef', 'kern_mut_exe'}
ALWAYS = {'rack_tsan_gate', 'aufnahme_handoff_gate'}
TARGET_CMDS = {'add_executable', 'add_library', 'target_link_libraries', 'target_include_directories', 'target_compile_definitions',
               'target_compile_options', 'target_sources', 'set_target_properties', 'add_dependencies'}
INERT = {'string', 'list', 'set', 'unset', 'get_filename_component', 'else', 'elseif', 'message', 'cdj_require_selector'}
IDENT = re.compile(r'[A-Za-z_][A-Za-z0-9_]*')


def mentions(text):
    return 'mutation' in text.lower()


def parse(text):
    """The commands of a CMake file as dicts: name, args (raw tokens), start and end offsets."""
    n, i, cmds = len(text), 0, []

    def comment_end(i):
        m = re.match(r'#\[(=*)\[', text[i:])
        if m:
            j = text.find(']' + m.group(1) + ']', i)
            return n if j < 0 else j + len(m.group(1)) + 2
        j = text.find('\n', i)
        return n if j < 0 else j

    while i < n:
        c = text[i]
        if c == '#':
            i = comment_end(i)
            continue
        if c.isspace():
            i += 1
            continue
        m = IDENT.match(text, i)
        if not m:
            raise ValueError('cannot parse at offset %d: %r' % (i, text[i:i + 40]))
        j = m.end()
        while text[j] in ' \t':
            j += 1
        if text[j] != '(':
            raise ValueError('expected ( after %s at offset %d' % (m.group(0), i))
        j, depth, args, cur = j + 1, 1, [], ''
        while depth:
            c = text[j]
            if c == '"':
                k = j + 1
                while text[k] != '"':
                    k += 2 if text[k] == '\\' else 1
                cur, j = cur + text[j:k + 1], k + 1
            elif c == '[' and re.match(r'\[=*\[', text[j:]):
                close = ']' + re.match(r'\[(=*)\[', text[j:]).group(1) + ']'
                k = text.find(close, j) + len(close)
                cur, j = cur + text[j:k], k
            elif c == '#':
                j = comment_end(j)
            elif c in '()':
                depth += 1 if c == '(' else -1
                if depth:
                    cur += c
                j += 1
            elif c.isspace():
                if cur:
                    args.append(cur)
                    cur = ''
                j += 1
            else:
                cur += text[j:j + 2] if c == '\\' else c
                j += 2 if c == '\\' else 1
        if cur:
            args.append(cur)
        cmds.append(dict(name=m.group(0), args=args, start=i, end=j))
        i = j
    return cmds


def mutation_name(cmd):
    """The name a command creates or configures, '' if it is not one of the recognised kinds."""
    a, name = cmd['args'], cmd['name'].lower()
    if name == 'add_test':
        return a[a.index('NAME') + 1] if 'NAME' in a else ''
    if name in TARGET_CMDS or name in CALLS:
        return a[0] if a else ''
    return ''


def build_tree(cmds, text):
    """Nest the commands: every command gets 'children' (blocks) and 'close' (its end command)."""
    root, stack = [], []
    for c in cmds:
        c['raw'] = text[c['start']:c['end']]
        c['children'] = []
        low = c['name'].lower()
        if low in CLOSERS:
            stack.pop()['close'] = c
            continue
        (stack[-1]['children'] if stack else root).append(c)
        if low in BLOCKS:
            stack.append(c)
    if stack:
        raise ValueError('unbalanced block commands')
    return root


def decide(nodes):
    """Mark nodes with c['drop'] = True when they go. Returns True when anything below was dropped."""
    touched = False
    for c in nodes:
        low = c['name'].lower()
        c['drop'] = False
        if low in BLOCKS:
            touched |= decide(c['children'])
        elif low in ALWAYS:
            c['drop'] = True
        elif low == 'set_tests_properties':
            names = c['args'][:c['args'].index('PROPERTIES')] if 'PROPERTIES' in c['args'] else c['args']
            keep = [x for x in names if not mentions(x)]
            c['drop'] = not keep
            c['rename'] = bool(keep) and len(keep) < len(names)
        elif (low in TARGET_CMDS or low in CALLS or low == 'add_test') and mentions(mutation_name(c)):
            c['drop'] = True
        touched |= c['drop'] or bool(c.get('rename'))
    return touched


def prune(nodes):
    """A block whose children are all dropped or inert bookkeeping, with at least one dropped, goes with its header."""
    for c in nodes:
        if c['name'].lower() in BLOCKS:
            prune(c['children'])
            rest = [k for k in c['children'] if not k['drop']]
            if c['name'].lower() != 'function' and len(rest) < len(c['children']) and all(
                    k['name'].lower() in INERT or (k['name'].lower() in BLOCKS and k['drop']) for k in rest):
                c['drop'] = True


def flatten(nodes):
    for c in nodes:
        yield c
        yield from flatten(c['children'])
        if 'close' in c:
            yield c['close']


def mark_below(nodes, dead=False):
    """Everything below a dropped block goes with it."""
    for c in nodes:
        if dead:
            c['drop'] = True
        mark_below(c['children'], dead or c['drop'])


def process(text):
    """Returns (new text, orphaned variables, leftover lines that still mention mutation in code)."""
    root = build_tree(parse(text), text)
    decide(root)
    prune(root)
    mark_below(root)
    # a helper function goes when no kept command calls it any more
    for c in flatten(root):
        if c['name'].lower() == 'function' and c['args'][0] in HELPERS and not c['drop']:
            called = any(k['name'] == c['args'][0] and not k['drop'] for k in flatten(root))
            c['drop'] = not called
    prune(root)
    mark_below(root)
    for c in flatten(root):
        if 'close' in c:
            c['close']['drop'] = c['drop']
    lines = text.split('\n')
    starts = [0]
    for line in lines:
        starts.append(starts[-1] + len(line) + 1)

    def line_of(off):
        lo, hi = 0, len(lines)
        while lo < hi:
            mid = (lo + hi) // 2
            lo, hi = (mid + 1, hi) if starts[mid + 1] <= off else (lo, mid)
        return lo

    drop_lines, keep_lines, rewrites = set(), set(), []
    for c in flatten(root):
        span = range(line_of(c['start']), line_of(c['end'] - 1) + 1)
        (drop_lines if c['drop'] else keep_lines).update(span)
        if not c['drop'] and (c.get('rename') or (c['name'].lower() == 'foreach' and mentions(c['raw']))):
            rewrites.append(c)
    clash = sorted(drop_lines & keep_lines)
    if clash:
        raise ValueError('a removed command shares line %d with a kept one' % (clash[0] + 1))
    out = list(lines)
    for c in rewrites:
        raw, cut = c['raw'], len(c['raw'])
        if c['name'].lower() == 'set_tests_properties':
            cut = raw.index('PROPERTIES')
        head = re.sub(r'\s+[^\s()]*mutation[^\s()]*', '', raw[:cut], flags=re.I)
        first, last = line_of(c['start']), line_of(c['end'] - 1)
        new = (text[starts[first]:c['start']] + head + raw[cut:] + text[c['end']:starts[last + 1] - 1]).split('\n')
        out[first:last + 1] = new + [None] * (last - first + 1 - len(new))
    kept = []   # (text, original line)
    for i, line in enumerate(out):
        if i in drop_lines:
            while kept and kept[-1][0] is not None and kept[-1][0].lstrip().startswith('#'):   # its comment block goes too
                kept.pop()
        elif line is not None:
            kept.append((line, i))
    result = []
    for line, _ in kept:
        if not (line.strip() == '' and result and result[-1].strip() == ''):
            result.append(line)
    new_text = '\n'.join(result)
    leftover = [l.strip()[:100] for l in new_text.split('\n') if mentions(l.split('#')[0])]
    return new_text, orphans(text, new_text), leftover


def orphans(old, new):
    """Variables that were set in the new text, used by the old one and by nothing in the new one."""
    found = []
    for m in re.finditer(r'^\s*set\(\s*([A-Za-z0-9_]+)', new, re.M):
        v = m.group(1)
        uses_new = len(re.findall(r'\b' + v + r'\b', new))
        uses_old = len(re.findall(r'\b' + v + r'\b', old))
        if uses_new == 1 and uses_old > 1:
            found.append(v)
    return found


def main(argv):
    check = '--check' in argv
    files = [a for a in argv if not a.startswith('--')]
    if not files:
        print(__doc__.split('usage:')[1], file=sys.stderr)
        return 2
    changed = 0
    for f in files:
        with open(f, encoding='utf-8') as fh:
            old = fh.read()
        try:
            new, orph, left = process(old)
        except ValueError as err:
            print('%s: %s' % (f, err), file=sys.stderr)
            return 3
        for v in orph:
            print('%s: orphan: %s' % (f, v))
        for l in left:
            print('%s: leftover: %s' % (f, l))
        if new != old:
            changed += 1
            print('%s: %d -> %d lines' % (f, old.count('\n'), new.count('\n')))
            if not check:
                with open(f, 'w', encoding='utf-8') as fh:
                    fh.write(new)
    return 1 if check and changed else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
