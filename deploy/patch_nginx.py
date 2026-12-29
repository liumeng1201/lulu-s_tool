#!/usr/bin/env python3
"""往 nginx 分发表里登记 lulu 服务（幂等；先备份再改；reload 由 deploy/bootstrap.sh 执行）"""
import shutil
import time

CONF = "/etc/nginx/conf.d/altare-dispatch.conf"

with open(CONF, encoding="utf-8") as f:
    src = f.read()

if "lulu.altare.bhawk.de5.net lulu;" in src and "lulu 12180;" in src:
    print("already patched, nothing to do")
    raise SystemExit(0)

bak = f"{CONF}.bak-{time.strftime('%Y%m%d%H%M%S')}"
shutil.copy2(CONF, bak)
print("backup ->", bak)

a_old = "    sms.altare.bhawk.de5.net sms;\n"
a_new = a_old + "    lulu.altare.bhawk.de5.net lulu;\n"
b_old = "    sms 18089;\n"
b_new = b_old + "    lulu 12180;\n"

if a_old not in src or b_old not in src:
    raise SystemExit("anchor lines not found, abort without writing")

src = src.replace(a_old, a_new, 1).replace(b_old, b_new, 1)
with open(CONF, "w", encoding="utf-8") as f:
    f.write(src)
print("patched", CONF)
print("----")
print(src)
