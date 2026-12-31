#!/usr/bin/env python3
"""Writes a CycloneDX 1.5 SBOM of one program for one target: the Rust crates compiled into it, the libraries its page
carries and the dictionaries it holds.

    python3 scripts/sbom.py grt-grid --target x86_64-unknown-linux-gnu -o grt-grid-linux.cdx.json

The same tree gives the same file: no timestamp unless SOURCE_DATE_EPOCH is set, and a serial number made from the content.
"""
import argparse
import datetime
import hashlib
import json
import os
import pathlib
import re
import subprocess
import tomllib
import uuid

ROOT = pathlib.Path(__file__).resolve().parent.parent
VENDOR = ROOT / 'core'

# The folders of core/ that scripts/sync-core.mjs copies into each program, and the files that make each library.
LIBRARIES = {
    'vendor': {'pdf-lib': ['pdf-lib.esm.js'], 'markdown-it': ['markdown-it.min.js']},
    'vendor-math': {'mathjax': ['mathjax-tex-mml-svg.js'], 'mathjax-newcm-font': ['mathjax-newcm-font']},
    'vendor-lang': {'opencc-js': ['opencc-full.js']},
}
WITH_FORMULAS = ('grt-paper', 'grt-slides', 'grt-notes')
WITH_CHINESE = ('grt-paper', 'grt-grid')
READ_LIBRARIES = {'pdfjs-dist': ['pdf.mjs', 'pdf.worker.mjs', 'cmaps', 'standard_fonts', 'wasm'], 'tesseract.js': ['tesseract']}

# What each feature of core/grt-app compiles in, from core/dictionaries.
DICTIONARIES = {
    'spelling': ['it_IT.aff.br', 'it_IT.dic.br', 'en_US.aff.br', 'en_US.dic.br'],
    'hyphenation': ['hyph_it_IT.dic', 'hyph_en_US.dic.br'],
    'writing-tools': ['th_it_IT_v2.dat.gz', 'th_en_US_v2.dat.gz', 'hanja.txt.gz'],
}


def crates(folder, name, target):
    """Name, version and licence of every crate the program links on `target`, from cargo tree."""
    out = subprocess.run(
        ['cargo', 'tree', '-p', name, '--target', target, '-e', 'normal', '--prefix', 'none', '-f', '{p}\t{l}'],
        cwd=folder, check=True, capture_output=True, text=True).stdout
    found = {}
    for line in out.splitlines():
        head, _, licence = line.partition('\t')
        parts = head.split()
        if len(parts) < 2 or not parts[1].startswith('v'):
            continue
        local = len(parts) > 2 and parts[2].startswith('(') and parts[2] != '(proc-macro)'
        found[(parts[0], parts[1][1:])] = (licence.strip().removesuffix(' (*)'), local)
    return found


def checksums(folder):
    """Registry checksums from Cargo.lock, by name and version."""
    lock = tomllib.loads((folder / 'Cargo.lock').read_text())
    return {(p['name'], p['version']): p['checksum'] for p in lock['package'] if 'checksum' in p}


def digest(paths):
    """One SHA-256 over a file, or over the names and contents of several."""
    files = sorted(f for p in paths for f in ([p] if p.is_file() else p.rglob('*')) if f.is_file())
    if not files:
        raise SystemExit(f'Missing: {", ".join(map(str, paths))}')
    if len(files) == 1:
        return hashlib.sha256(files[0].read_bytes()).hexdigest()
    whole = hashlib.sha256()
    for f in files:
        whole.update(f'{hashlib.sha256(f.read_bytes()).hexdigest()}  {f.name}\n'.encode())
    return whole.hexdigest()


def versions(path):
    """Version and licence of each library in a VERSIONS.txt, by name."""
    lines = re.findall(r'^(\S+)\s+([\d.]+)\s+\(([^)]+)\)', path.read_text(), re.M)
    return {name: (version, licence) for name, version, licence in lines}


def library(folder, name, files):
    version, licence = versions(folder / 'VERSIONS.txt')[name]
    paths = [folder / f for f in files if (folder / f).exists()]
    return {
        'type': 'library', 'bom-ref': f'pkg:npm/{name}@{version}', 'name': name, 'version': version, 'purl': f'pkg:npm/{name}@{version}',
        'licenses': [{'expression': licence}], 'hashes': [{'alg': 'SHA-256', 'content': digest(paths)}],
    }


def dictionary(name):
    content = hashlib.sha256((VENDOR / 'dictionaries' / name).read_bytes()).hexdigest()
    return {
        'type': 'data', 'bom-ref': f'dictionary:{name}', 'group': 'dictionaries', 'name': name, 'version': content[:12],
        'hashes': [{'alg': 'SHA-256', 'content': content}], 'licenses': [{'license': {'name': 'as core/dictionaries/README.md says'}}],
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('program')
    ap.add_argument('--target', required=True)
    ap.add_argument('-o', '--output', required=True)
    args = ap.parse_args()

    folder = ROOT / 'modules' / args.program / 'src-tauri'
    config = json.loads((folder / 'tauri.conf.json').read_text())
    sums = checksums(folder)
    components = []
    for (name, ver), (licence, local) in sorted(crates(folder, args.program, args.target).items()):
        if local:
            continue
        c = {'type': 'library', 'bom-ref': f'pkg:cargo/{name}@{ver}', 'name': name, 'version': ver, 'purl': f'pkg:cargo/{name}@{ver}'}
        if licence:
            c['licenses'] = [{'expression': licence.replace('/', ' OR ')}]
        if (name, ver) in sums:
            c['hashes'] = [{'alg': 'SHA-256', 'content': sums[(name, ver)]}]
        components.append(c)

    kept = ['vendor'] + ['vendor-math'] * (args.program in WITH_FORMULAS) + ['vendor-lang'] * (args.program in WITH_CHINESE)
    components += [library(VENDOR / part, name, files) for part in kept for name, files in LIBRARIES[part].items()]
    if args.program == 'grt-read':
        components += [library(ROOT / 'modules/grt-read/src/vendor', name, files) for name, files in READ_LIBRARIES.items()]

    manifest = tomllib.loads((folder / 'Cargo.toml').read_text())
    features = set(manifest['dependencies']['grt-app'].get('features', []))
    if 'writing-tools' in features:
        features.add('hyphenation')
    components += [dictionary(name) for feature in sorted(features & DICTIONARIES.keys()) for name in DICTIONARIES[feature]]

    bom = {
        'bomFormat': 'CycloneDX',
        'specVersion': '1.5',
        'version': 1,
        'metadata': {
            'component': {'type': 'application', 'bom-ref': args.program, 'name': config['productName'], 'version': config['version'], 'licenses': [{'license': {'id': 'MIT'}}]},
            'properties': [{'name': 'grt:target', 'value': args.target}],
        },
        'components': components,
    }
    epoch = os.environ.get('SOURCE_DATE_EPOCH')
    if epoch:
        bom['metadata']['timestamp'] = datetime.datetime.fromtimestamp(int(epoch), datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
    body = json.dumps(bom, sort_keys=True, ensure_ascii=False)
    bom['serialNumber'] = f'urn:uuid:{uuid.uuid5(uuid.NAMESPACE_URL, hashlib.sha256(body.encode()).hexdigest())}'
    pathlib.Path(args.output).write_text(json.dumps(bom, indent=1, sort_keys=True, ensure_ascii=False) + '\n')
    print(f'{args.output}: {len(components)} components')


if __name__ == '__main__':
    main()
