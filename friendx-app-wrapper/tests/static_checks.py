import json,plistlib,re,xml.etree.ElementTree as ET
from pathlib import Path
from PIL import Image
r=Path(__file__).resolve().parents[1]
m=json.loads((r/'pwa/app/manifest.webmanifest').read_text())
assert m['scope']=='/' and m['start_url']=='/#day1' and m['display']=='standalone' and m['id']=='/'
for icon in m['icons']:
 p=r/'pwa'/icon['src'].lstrip('/')
 size=tuple(map(int,icon['sizes'].split('x')))
 assert Image.open(p).size==size
assert not list((r/'pwa').rglob('*service-worker*'))
native=r/'ios/FriendX'
info=plistlib.loads((native/'Info.plist').read_bytes())
assert 'NSAppTransportSecurity' not in info
assert 'NSMicrophoneUsageDescription' in info and 'NSCameraUsageDescription' in info
assert Image.open(native/'Assets.xcassets/AppIcon.appiconset/icon-1024.png').size==(1024,1024)
app=(native/'FriendXApp.swift').read_text()
assert [x for x in re.findall(r'ProductTab\("[^"]+", "([^"]+)"',app)]==['Day1','News','Ideas','Tasks','Agents']
assert 'ProductTab("agents", "Agents", "person.2")' in app
assert 'https://office.friendx.top/workspace/team/' not in app
assert 'https://friendx.top/agent/catalog.json' in app
nav=(native/'NavigationPolicy.swift').read_text()
assert 'trustedHosts.contains(host)' in nav and 'url.scheme?.lowercased() == "https"' in nav
web=(native/'FriendXWebView.swift').read_text()
assert 'evaluateJavaScript' not in web and 'addScriptMessageHandler' not in web and 'customUserAgent' not in web
assert 'requestMediaCapturePermissionFor origin' in web and '.prompt : .deny' in web
project=(r/'ios/FriendX.xcodeproj/project.pbxproj').read_text()
ids=re.findall(r'^\s*([A-F0-9]{24}) =',project,re.M)
assert len(ids)==len(set(ids)) and all(x in ids for x in re.findall(r'\b[A-F][A-F0-9]{23}\b',project))
for name in ['FriendXApp.swift','FriendXWebView.swift','NavigationPolicy.swift','Assets.xcassets','Info.plist']:
 assert (native/name).exists() and name in project
ET.parse(r/'ios/FriendX.xcodeproj/xcshareddata/xcschemes/FriendX.xcscheme')
print('PASS static candidate: manifest/icons, five tabs, no fake tenant access, project references, secure defaults. Swift compilation NOT tested.')
