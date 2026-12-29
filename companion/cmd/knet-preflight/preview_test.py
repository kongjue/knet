from playwright.sync_api import sync_playwright
import hashlib
def route(r):
 if r.request.url.endswith('/check'):r.fulfill(json=[dict(OK=True),dict(OK=False,Hash=hashlib.sha256(b'ui').hexdigest())])
 elif r.request.url.endswith('.svg'):r.fulfill(path='icon.svg')
 else:r.fulfill(path='index.html')
with sync_playwright() as pw:
 b=pw.chromium.launch()
 for w,h in [(390,844),(1440,900)]:
  for theme in ('light','dark'):
   p=b.new_page(viewport=dict(width=w,height=h),color_scheme=theme)
   p.route('**/*',route)
   p.goto('http://127.0.0.1/#demo')
   p.wait_for_selector('button:visible')
   assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
   p.screenshot(path=f'{w}-{theme}.png')
   p.locator('input').last.set_input_files(dict(name='demo.kpkg',mimeType='application/octet-stream',buffer=b'ui'))
   p.wait_for_selector('button:visible',state='hidden',timeout=3000)
   print(p.locator('aside').inner_text(),p.locator('button:visible').count())
   p.close()
 b.close()

