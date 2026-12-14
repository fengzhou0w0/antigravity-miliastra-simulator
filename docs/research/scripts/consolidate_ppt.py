# SPDX-License-Identifier: GPL-3.0-or-later
# Sanitized archive of the original research automation script used to analyze ppt.070077.xyz/beyond-ai
import json
import glob
import os

out_dir = r"<artifact-dir>\browser_sandbox\outputs"
shots_dir = r"<artifact-dir>\browser_sandbox\screenshots"
scratch_dir = r"<artifact-dir>\scratch"
os.makedirs(scratch_dir, exist_ok=True)

files = sorted(
    glob.glob(os.path.join(out_dir, "step_*.json")),
    key=lambda p: int(os.path.basename(p).split("_")[1].split(".")[0]),
)

full_dump = {}
for f in files:
    name = os.path.basename(f)
    with open(f, "r", encoding="utf-8") as fp:
        data = json.load(fp)
    full_dump[name] = data
    print(f"{name} ({os.path.getsize(f)}B): ok={data.get('ok')} | {data.get('intent', '')[:90]}")

# Build clean Markdown corpus of all 38 slides + toggles + notes + sources + links
slides = []
if "step_6.json" in full_dump:
    slides.extend(full_dump["step_6.json"]["value"]["part1"])
if "step_9.json" in full_dump:
    slides.extend(full_dump["step_9.json"]["value"]["part2"])

notes_map = {}
for sname in ["step_70.json", "step_72.json", "step_74.json"]:
    if sname in full_dump and full_dump[sname].get("ok"):
        for n in full_dump[sname]["value"].get("notes", []):
            notes_map[n["slide"]] = n["text"]

sources_map = {}
for sname in ["step_29.json", "step_32.json"]:
    if sname in full_dump and full_dump[sname].get("ok"):
        for src in full_dump[sname]["value"].get("sources", []):
            sources_map[src["id"]] = src

md_lines = ["# 《千星奇域2D游戏AI工作流》完整提取语料 (38 Slides + Toggles + Sources + Notes)\n"]
md_lines.append("原始链接: https://ppt.070077.xyz/beyond-ai/index.html\n")

if "step_1067.json" in full_dump and full_dump["step_1067.json"].get("ok"):
    md_lines.append("## 目录 (TOC)\n```text\n" + full_dump["step_1067.json"]["value"].get("tocHtml", "") + "\n```\n")

for s in slides:
    idx = s["slide"]
    sid = s.get("id", "")
    md_lines.append(f"---\n## Slide {idx:02d} (`#{sid}`)\n")
    md_lines.append("### 默认可见正文\n```text\n" + s.get("txt", "") + "\n```\n")
    if sid in sources_map:
        exp = sources_map[sid]
        if exp.get("txt") and exp["txt"] != s.get("txt"):
            md_lines.append("### 展开来源/切换页签后正文\n```text\n" + exp["txt"] + "\n```\n")
        if exp.get("links"):
            md_lines.append("### 本页链接\n")
            for lk in exp["links"]:
                md_lines.append(f"- [{lk.get('t', '')}]({lk.get('h', '')})")
            md_lines.append("")
    if idx in notes_map:
        md_lines.append(f"### 演讲者备注\n`{notes_map[idx]}`\n")

# Append extra step insights (toggles, copy payloads, code blocks, all links, extra steps)
md_lines.append("---\n## 补充提取：代码块、切换状态、复制提示词与全部外链\n")
for extra_step in ["step_13.json", "step_15.json", "step_17.json", "step_23.json", "step_27.json", "step_39.json", "step_58.json", "step_60.json", "step_129.json", "step_695.json", "step_769.json", "step_1067.json", "step_2678.json"]:
    if extra_step in full_dump and full_dump[extra_step].get("ok"):
        md_lines.append(f"### {extra_step}: {full_dump[extra_step].get('intent', '')}\n```json\n" + json.dumps(full_dump[extra_step].get("value"), ensure_ascii=False, indent=2) + "\n```\n")

shots = sorted(glob.glob(os.path.join(shots_dir, "*.png")))
md_lines.append("---\n## 已保存的高清截图清单\n")
for sh in shots:
    md_lines.append(f"- `{sh}`")

out_md = os.path.join(scratch_dir, "ppt_extracted_full.md")
with open(out_md, "w", encoding="utf-8") as fp:
    fp.write("\n".join(md_lines))

print(f"DONE! Slides={len(slides)}, Screenshots={len(shots)}, Markdown={out_md} ({os.path.getsize(out_md)} bytes)")
