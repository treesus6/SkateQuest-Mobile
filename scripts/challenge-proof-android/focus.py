"""Strict focused-window evidence for disposable Android QA."""
import re

FIELD = re.compile(r'^\s*(?:mCurrentFocus\s*=|mFocusedWindow\s*=|FocusedWindow\s*[:=])\s*(.*)$')
RESUMED = re.compile(r'^\s*(?:topResumedActivity\s*=|mResumedActivity\s*:)')
def candidates(dump):
    return [line.strip() for line in dump.splitlines() if FIELD.match(line)]
def present(lines):
    return [line for line in lines if FIELD.match(line).group(1).strip().lower() not in ('', 'null', '<null>', 'none')]
def select_focus(window, input_dump, activities):
    # Never skip a non-app or conflicting actual focus in favor of an app
    # recorded elsewhere. Only fall back if the higher-priority source is absent/null.
    for name, dump in (('window', window), ('input', input_dump), ('activities', activities)):
        active = present(candidates(dump))
        if active:
            return name, active
    return 'unavailable', []
def activity_is_focused(lines, package):
    component = re.compile(re.escape(package)+r'/(?:\.|'+re.escape(package)+r'\.)MainActivity\b')
    return bool(lines) and all(component.search(line) for line in lines)
def resumed_lines(dump):
    return [line.strip() for line in dump.splitlines() if RESUMED.match(line)]
