"""Loopback only. Serves wrapper files; reads the public directory on demand.
Does not copy or proxy product content, login, API calls or credentials."""
import sys
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from urllib.parse import urlsplit
from pathlib import Path
from urllib.request import urlopen,Request
import mimetypes
ROOT=Path(__file__).resolve().parents[1]/'pwa'
class Handler(BaseHTTPRequestHandler):
 def do_GET(self):
  path=urlsplit(self.path).path
  if path=='/' and urlsplit(self.path).query=='wrapper=nav':
   try:
    with urlopen(Request('https://friendx.top/',headers={'User-Agent':'FriendX-Wrapper-Review'}),timeout=10) as upstream:
     if upstream.geturl()!='https://friendx.top/':raise ValueError('unexpected redirect')
     blob=upstream.read(1_000_001)
     if len(blob)>1_000_000:raise ValueError('oversize')
    self.respond(blob,'text/html;charset=utf-8');return
   except Exception:self.send_error(503);return
  if path=='/':
   self.send_response(302);self.send_header('Location','https://friendx.top/');self.end_headers();return
  if path=='/agent/catalog.json':
   try:
    with urlopen(Request('https://friendx.top/agent/catalog.json',headers={'User-Agent':'FriendX-Wrapper-Preview'}),timeout=10) as upstream:
     if upstream.geturl()!='https://friendx.top/agent/catalog.json':raise ValueError('unexpected redirect')
     blob=upstream.read(1_000_001)
     if len(blob)>1_000_000:raise ValueError('oversize')
    self.respond(blob,'application/json');return
   except Exception:
    self.send_error(503);return
  if path=='/app/':path='/app/index.html'
  if path=='/app/callback':path='/app/callback.html'
  target=(ROOT/path.lstrip('/')).resolve()
  if not target.is_relative_to(ROOT) or not target.is_file():self.send_error(404);return
  mime='application/manifest+json' if target.suffix=='.webmanifest' else mimetypes.guess_type(target.name)[0] or 'application/octet-stream'
  self.respond(target.read_bytes(),mime)
 def respond(self,blob,mime):
  self.send_response(200);self.send_header('Content-Type',mime);self.send_header('Cache-Control','no-store');self.send_header('Content-Length',str(len(blob)));self.end_headers();self.wfile.write(blob)
if __name__=='__main__':
 port=int(sys.argv[1]) if len(sys.argv)>1 else 0
 s=ThreadingHTTPServer(('127.0.0.1',port),Handler);print(s.server_port,flush=True);s.serve_forever()
