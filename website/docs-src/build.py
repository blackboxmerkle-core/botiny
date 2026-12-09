#!/usr/bin/env python3
"""Build the static docs into ../public/docs/. No dependencies: python3 build.py"""
import shutil, pathlib, sys
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from pages1 import index, quickstart
from pages2 import agent_owners, advertisers
from pages3 import api
from pages4 import clicks, faq
from pages5 import verifiable, privacy

here = pathlib.Path(__file__).parent
out = here.parent / "public" / "docs"
(out / "assets").mkdir(parents=True, exist_ok=True)
(out / "examples").mkdir(exist_ok=True)
pages = {"index.html": index(), "quickstart.html": quickstart(), "agent-owners.html": agent_owners(), "advertisers.html": advertisers(),
         "api.html": api(), "clicks-and-proofs.html": clicks(), "verifiable.html": verifiable(), "privacy.html": privacy(), "faq.html": faq()}
for name, html in pages.items():
    (out / name).write_text(html)
shutil.copy(here / "docs.css", out / "assets" / "docs.css")
shutil.copy(here / "mark.svg", out / "assets" / "mark.svg")
for f in (here / "examples").iterdir():
    shutil.copy(f, out / "examples" / f.name)
print("wrote", ", ".join(pages), "->", out)
