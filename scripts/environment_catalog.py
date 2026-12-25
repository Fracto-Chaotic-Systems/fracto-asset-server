"""Search and check the local model, media and MIDI catalog without external services."""
import argparse
import hashlib
import json
import os
from pathlib import Path

MEDIA_FORMATS = {'image': {'jpg', 'jpeg', 'png', 'webp', 'gif'}, 'video': {'mp4'}, 'audio': {'mp3', 'ogg', 'wav'}}

ROOT = Path(os.environ.get('FRACTO_ENVIRONMENT_CATALOG_DIR', Path(__file__).resolve().parents[1] / 'models'))


def local_path(base, relative):
    path = (base / relative).resolve()
    if not path.is_relative_to(base.resolve()):
        raise ValueError(f'Path outside asset directory: {relative}')
    return path


def check_media(record):
    """Media records keep the shared layout plus a `media` section; no 3D construction."""
    media = record.get('media') or {}
    kind = media.get('type')
    fmt = (record['runtime'].get('format') or '').lower()
    if record.get('model_category') != 'media' or kind not in MEDIA_FORMATS:
        raise ValueError(f"Invalid media record: {record['id']}")
    if fmt not in MEDIA_FORMATS[kind] or media.get('format') != fmt:
        raise ValueError(f"Media format mismatch: {record['id']}")
    if kind != 'image' and not media.get('duration_s'):
        raise ValueError(f"Missing media duration: {record['id']}")
    if record.get('construction') is not None:
        raise ValueError(f"Media record has 3D construction: {record['id']}")


def check_midi(record):
    """MIDI records keep the shared layout plus a `midi` section of measured facts."""
    midi = record.get('midi') or {}
    if record.get('model_category') != 'midi' or record['runtime'].get('format') != 'mid':
        raise ValueError(f"Invalid MIDI record: {record['id']}")
    if midi.get('schema_version') != 1 or not isinstance(midi.get('tracks'), int) or midi.get('format') not in (0, 1, 2):
        raise ValueError(f"Invalid MIDI facts: {record['id']}")
    if record.get('construction') is not None:
        raise ValueError(f"MIDI record has 3D construction: {record['id']}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['list', 'validate'])
    parser.add_argument('query', nargs='?', default='')
    args = parser.parse_args()
    catalog = json.loads((ROOT / 'catalog.json').read_text())
    seen = set()
    for entry in catalog['assets']:
        record_path = local_path(ROOT, entry['record'])
        record = json.loads(record_path.read_text())
        asset_id = record['id']
        if asset_id in seen or asset_id != entry['id']:
            raise ValueError(f'Duplicate or mismatched ID: {asset_id}')
        seen.add(asset_id)
        if args.command == 'list':
            searchable = ' '.join([asset_id, record['name'], *record['tags']]).lower()
            if args.query.lower() in searchable:
                print(f"{asset_id} v{record['version']}: {record['name']} "
                      f"[license: {record['attribution']['status']}]")
            continue
        base = record_path.parent
        for source in record['sources']:
            path = local_path(base, source['path'])
            actual = hashlib.sha256(path.read_bytes()).hexdigest()
            if actual != source['sha256']:
                raise ValueError(f'Source checksum mismatch: {path}')
        preview = record.get('preview') or {}
        if not isinstance(preview, dict):  # expressions name theirs
            preview = {}
        for relative in [record['runtime']['path'], *([preview['path']] if preview.get('path') else []),
                         *record['working_files']]:
            if relative and not local_path(base, relative).is_file():
                raise ValueError(f'Missing asset file: {relative}')
        if record.get('model_category') == 'media' or entry['record'].startswith('media/'):
            check_media(record)
        if record.get('model_category') == 'midi' or entry['record'].startswith('midi/'):
            check_midi(record)
        print(f"OK {asset_id}; attribution: {record['attribution']['status']}; "
              f"runtime: {record['runtime']['status']}")
    if args.command == 'validate':
        for entry in catalog['assets']:
            record = json.loads(local_path(ROOT, entry['record']).read_text())
            if record.get('parent_id') and record['parent_id'] not in seen:
                raise ValueError(f"Unknown parent: {record['parent_id']}")
        print(f'Validated {len(seen)} asset(s).')


if __name__ == '__main__':
    main()
