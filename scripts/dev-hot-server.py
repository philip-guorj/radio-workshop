#!/usr/bin/env python3
"""
本地热更联调服务（仅用于模拟器验证，不用于生产）。

为什么需要它：
  Capacitor App 从内置 bundle 加载时 origin 是 https://localhost，
  请求任何外部地址都属跨源，WebView 要求响应带 CORS 头。
  python -m http.server 不带 CORS，会表现为 "network error"，
  掩盖真正的业务问题。

用法：python3 scripts/dev-hot-server.py [--port 8899] [--root shop/web]
"""
import argparse
import os
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer


class CORSHandler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        '.zip': 'application/zip',
        '.json': 'application/json; charset=utf-8',
        '.js': 'application/javascript; charset=utf-8',
    }

    def end_headers(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', '*')
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(204)
        self.end_headers()

    def log_message(self, fmt, *args):
        # 精简日志：只关心失败与清单/包请求
        msg = fmt % args
        if any(k in msg for k in ('app-version', '.zip', ' 404 ', ' 500 ')):
            sys.stderr.write('[dev-hot] %s\n' % msg)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--port', type=int, default=8899)
    ap.add_argument('--root', default='shop/web')
    args = ap.parse_args()

    root = os.path.abspath(args.root)
    if not os.path.isdir(root):
        sys.exit('目录不存在: %s' % root)
    os.chdir(root)
    print('[dev-hot] serving %s on 0.0.0.0:%d (CORS enabled)' % (root, args.port))
    ThreadingHTTPServer(('0.0.0.0', args.port), CORSHandler).serve_forever()


if __name__ == '__main__':
    main()
