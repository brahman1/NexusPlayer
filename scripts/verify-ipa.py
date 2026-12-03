"""Read IPA metadata without executing it. Not Apple codesign verification."""
import hashlib
import json
import plistlib
import sys
import zipfile
from pathlib import Path


def main():
    file = Path(sys.argv[1]).resolve()
    tv = len(sys.argv) > 2 and sys.argv[2] == 'tv'
    with zipfile.ZipFile(file) as archive:
        infos = [entry for entry in archive.infolist() if entry.filename.startswith('Payload/')
                 and entry.filename.count('/') == 2 and entry.filename.endswith('.app/Info.plist')]
        assert len(infos) == 1, 'Expected exactly one main application'
        assert infos[0].file_size < 1024 * 1024, 'Oversized Info.plist'
        info = plistlib.loads(archive.read(infos[0]))
        prefix = infos[0].filename.rsplit('/', 1)[0] + '/'
        names = set(archive.namelist())
        assert info['CFBundleIdentifier'] == 'com.brahman1.nexusplayer', 'Wrong bundle identifier'
        assert ('AppleTVOS' if tv else 'iPhoneOS') in info['CFBundleSupportedPlatforms'], 'Wrong native platform'
        families = info['UIDeviceFamily']
        assert (3 in families) if tv else (1 in families and 2 in families), 'Wrong device families'
        assert prefix + 'main.jsbundle' in names, 'Missing offline JavaScript bundle'
        assert prefix + '_CodeSignature/CodeResources' in names, 'Missing code-signature resources'
        assert 'audio' in info.get('UIBackgroundModes', []), 'Missing background audio configuration'
        assert info.get('NSAppTransportSecurity', {}).get('NSAllowsArbitraryLoads'), 'HTTP source configuration missing'
        profile_path = prefix + 'embedded.mobileprovision'
        profile_expiration = None
        if profile_path in names:
            data = archive.read(profile_path)
            start, end = data.find(b'<?xml'), data.find(b'</plist>')
            if start >= 0 and end > start:
                profile = plistlib.loads(data[start:end + len(b'</plist>')])
                expiry = profile.get('ExpirationDate')
                profile_expiration = expiry.isoformat() if expiry else None
        report = {'file': file.name, 'bundleIdentifier': info['CFBundleIdentifier'],
                  'version': info['CFBundleShortVersionString'], 'buildNumber': info['CFBundleVersion'],
                  'minimumOSVersion': info.get('MinimumOSVersion'),
                  'platforms': info['CFBundleSupportedPlatforms'], 'deviceFamilies': families,
                  'offlineJavaScript': True, 'signatureResources': True,
                  'embeddedProfileExpiration': profile_expiration,
                  'scope': 'Metadata and signature-resource presence only; not Apple signature-chain, installation or review acceptance'}
    with file.open('rb') as stream:
        report['sha256'] = hashlib.file_digest(stream, 'sha256').hexdigest()
    print(json.dumps(report, indent=2))


if __name__ == '__main__':
    main()
