"""Catalogue an image, video or audio file as a media record in the shared catalog.

Copies the file unchanged into models/media/<id>/files/, measures it (Pillow for
images, ffprobe for video and audio) and writes asset.json with the same layout
as 3D records plus a `media` section. Refuses to overwrite an existing record.

  python3 catalogue_media.py FILE --id ID --name NAME --description TEXT
      [--folder PATH] [--tags a,b] [--provenance TEXT] [--todo TEXT]
      [--creator NAME] [--date YYYY-MM-DD]
"""
import argparse
import datetime
import hashlib
import json
import re
import shutil
import subprocess
from pathlib import Path

MODELS = Path(__file__).resolve().parents[1] / 'models'
MEDIA_FORMATS = {'image': {'jpg', 'jpeg', 'png', 'webp', 'gif'}, 'video': {'mp4'}, 'audio': {'mp3', 'ogg', 'wav'}}


def media_type(fmt):
    return next((kind for kind, formats in MEDIA_FORMATS.items() if fmt in formats), None)


def measure(path, kind, fmt):
    facts = {'schema_version': 1, 'type': kind, 'format': fmt, 'width': None, 'height': None,
             'duration_s': None, 'frame_rate': None, 'video_codec': None, 'audio_codec': None}
    if kind == 'image':
        from PIL import Image
        with Image.open(path) as image:
            facts['width'], facts['height'] = image.size
        return facts
    probe = json.loads(subprocess.run(
        ['ffprobe', '-v', 'error', '-show_entries',
         'format=duration:stream=codec_type,codec_name,width,height,avg_frame_rate', '-of', 'json', str(path)],
        check=True, capture_output=True, text=True).stdout)
    facts['duration_s'] = round(float(probe['format']['duration']), 3)
    for stream in probe['streams']:
        if stream['codec_type'] == 'video' and kind == 'video':
            facts['width'], facts['height'] = stream['width'], stream['height']
            facts['video_codec'] = stream['codec_name']
            num, den = (int(x) for x in stream['avg_frame_rate'].split('/'))
            facts['frame_rate'] = round(num / den, 3) if den else None
        elif stream['codec_type'] == 'audio':
            facts['audio_codec'] = stream['codec_name']
    return facts


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('file', type=Path)
    parser.add_argument('--id', required=True)
    parser.add_argument('--name', required=True)
    parser.add_argument('--description', required=True)
    parser.add_argument('--folder', default='')
    parser.add_argument('--tags', default='')
    parser.add_argument('--category', default='media')
    parser.add_argument('--provenance', default='', help='What is known about where the file came from')
    parser.add_argument('--todo', default='', help='Deployment checklist item, if the source must be confirmed')
    parser.add_argument('--creator', default='')
    parser.add_argument('--date', default=datetime.date.today().isoformat())
    args = parser.parse_args()
    if not re.fullmatch(r'[a-z][a-z0-9-]{0,63}', args.id):
        raise SystemExit('id must be lowercase letters, digits and hyphens')
    fmt = args.file.suffix.lower().lstrip('.')
    kind = media_type(fmt)
    if not kind:
        raise SystemExit(f'Unsupported media format: {fmt}')
    folder = MODELS / 'media' / args.id
    if folder.exists():
        raise SystemExit(f'Record already exists: {folder}')
    relative = f'files/{args.id}.{fmt}'
    (folder / 'files').mkdir(parents=True)
    shutil.copyfile(args.file, folder / relative)
    data = (folder / relative).read_bytes()
    record = {
        'schema_version': 1, 'id': args.id, 'version': '1.0.0', 'name': args.name,
        'description': args.description, 'category': args.category, 'model_category': 'media',
        'tags': [t for t in args.tags.split(',') if t], 'parent_id': None, 'imported_on': args.date,
        'attribution': {
            'status': 'recorded-unverified' if args.creator and not args.todo else 'unresolved',
            'creator_name': args.creator or None, 'creator_profile_url': None, 'source_url': None,
            'license_name': None, 'license_file': None, 'credit_text': None,
            'modification_conditions': None, 'redistribution_conditions': None,
            'notes': args.provenance or None},
        'sources': [{'path': relative, 'format': fmt, 'sha256': hashlib.sha256(data).hexdigest(), 'bytes': len(data)}],
        'working_files': [], 'preview': None,
        'runtime': {'path': relative, 'format': fmt, 'status': 'catalogued', 'files': [relative]},
        'media': measure(folder / relative, kind, fmt),
        'construction': None,
        'history': [{'date': args.date, 'action': 'catalogue',
                     'description': f'Catalogued from {args.file.name}, unchanged.'}],
        'folder_path': args.folder,
        'deployment_todo': ([{'id': 'provenance', 'added': args.date, 'item': args.todo}] if args.todo else []),
    }
    (folder / 'asset.json').write_text(json.dumps(record, indent=2, ensure_ascii=False) + '\n')
    catalog_path = MODELS / 'catalog.json'
    catalog = json.loads(catalog_path.read_text())
    catalog['assets'].append({'id': args.id, 'record': f'media/{args.id}/asset.json'})
    catalog_path.write_text(json.dumps(catalog, indent=2, ensure_ascii=False) + '\n')
    print(f"{args.id}: {kind} {record['media']['width']}x{record['media']['height']} -> media/{args.id}/{relative}")


if __name__ == '__main__':
    main()
