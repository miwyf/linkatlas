package main

import (
	"archive/zip"
	"bytes"
	"embed"
	"net/http"
	"strings"
)

// A portable skill contains only static instructions and the client, never instance data.
//
//go:embed skills/linkatlas/SKILL.md skills/linkatlas/agents/openai.yaml skills/linkatlas/scripts/linkatlas.py skills/linkatlas/scripts/install.py
var skillFiles embed.FS

func skillArchive() ([]byte, error) {
	var buf bytes.Buffer
	z := zip.NewWriter(&buf)
	for _, name := range []string{"SKILL.md", "agents/openai.yaml", "scripts/linkatlas.py", "scripts/install.py"} {
		data, err := skillFiles.ReadFile("skills/linkatlas/" + name)
		if err != nil {
			return nil, err
		}
		f, err := z.Create("linkatlas/" + name)
		if err != nil {
			return nil, err
		}
		if _, err = f.Write(data); err != nil {
			return nil, err
		}
	}
	if err := z.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}
func downloadSkill(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" {
		w.Header().Set("Allow", "GET")
		denied(w, "GET required", 405)
		return
	}
	var content []byte
	var err error
	if strings.HasSuffix(r.URL.Path, ".zip") {
		content, err = skillArchive()
		w.Header().Set("Content-Type", "application/zip")
		w.Header().Set("Content-Disposition", `attachment; filename="linkatlas-skill.zip"`)
	} else {
		content, err = skillFiles.ReadFile("skills/linkatlas/SKILL.md")
		w.Header().Set("Content-Type", "text/markdown; charset=utf-8")
		w.Header().Set("Content-Disposition", `attachment; filename="SKILL.md"`)
	}
	if err != nil {
		denied(w, "Skill unavailable", 500)
		return
	}
	w.Write(content)
}
