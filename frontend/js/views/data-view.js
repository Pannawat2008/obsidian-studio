// Data Pillar — YouTube Metadata Studio:
// Title (0/100), Format/Visibility, Description (0/5000), Chapters (00:00), Tags (0/500),
// Reference links, and 1-click Copy for YouTube Studio.

import { createIcon } from "../icons.js";
import { copyText, el, iconBtn, showToast, svgProgressBar, uid } from "../dom.js";
import {
  DESC_MAX_CHARS,
  TAGS_MAX_CHARS,
  TITLE_MAX_CHARS,
  countChars,
  countTagsChars,
  formatChaptersForYoutube,
  formatProjectMarkdown,
  validateChapters,
  validateExternalUrl,
} from "../validation.js";

export function renderDataView(container, ctx) {
  const project = ctx.project;
  if (!project) return;

  project.data ||= { description: "", chapters: [], tags: [], references: [], notes: "" };
  project.data.chapters ||= [];
  project.data.tags ||= [];
  project.data.references ||= [];

  // 1. Copy Action Strip
  const copyBar = el("div", { class: "q-strip justify-between" }, [
    el("div", { class: "q-row-flex w-auto" }, [
      createIcon("data", 15),
      el("span", { class: "q-card-title" }, "YOUTUBE STUDIO"),
    ]),
    el("div", { class: "q-row-flex w-auto flex-wrap" }, [
      el(
        "button",
        {
          type: "button",
          class: "q-btn primary",
          onClick: () => {
            const chapters = formatChaptersForYoutube(project.data.chapters);
            const full = chapters
              ? `${project.data.description || ""}\n\n${chapters}`
              : project.data.description || "";
            copyText(full.trim(), "Description copied");
          },
        },
        [createIcon("copy", 14), "DESC"]
      ),
      el(
        "button",
        {
          type: "button",
          class: "q-btn",
          onClick: () => copyText(project.data.tags.join(", "), "Tags copied"),
        },
        [createIcon("tag", 14), "TAGS"]
      ),
      el(
        "button",
        {
          type: "button",
          class: "q-btn",
          onClick: () => copyText(formatProjectMarkdown(project), "Brief copied"),
        },
        [createIcon("script", 14), "MD"]
      ),
    ]),
  ]);

  // 2. Title + Visibility + Description Card
  const tLenInit = countChars(project.title);
  const titleBadge = el(
    "span",
    { class: `q-badge${tLenInit > TITLE_MAX_CHARS ? " signal" : ""}` },
    `${tLenInit}/${TITLE_MAX_CHARS}`
  );
  const titleInput = el("input", {
    type: "text",
    class: "q-input",
    maxlength: String(TITLE_MAX_CHARS + 10),
    value: project.title || "",
    placeholder: "YouTube video title...",
    "aria-label": "Video title",
    onInput: (e) => {
      project.title = e.target.value;
      const len = countChars(e.target.value);
      titleBadge.textContent = `${len}/${TITLE_MAX_CHARS}`;
      titleBadge.classList.toggle("signal", len > TITLE_MAX_CHARS);
      ctx.syncTopTitle(e.target.value);
      ctx.scheduleSave();
    },
  });

  const visSeg = el(
    "div",
    { class: "q-seg-group", role: "group", "aria-label": "Visibility" },
    ["private", "unlisted", "public"].map((v) =>
      el(
        "button",
        {
          type: "button",
          class: `q-seg-btn${project.visibility === v ? " active" : ""}`,
          onClick: () => {
            project.visibility = v;
            ctx.saveAndRender();
          },
        },
        v.toUpperCase()
      )
    )
  );

  const dLenInit = countChars(project.data.description);
  const descBadge = el(
    "span",
    { class: `q-badge${dLenInit > DESC_MAX_CHARS ? " signal" : ""}` },
    `${dLenInit}/${DESC_MAX_CHARS}`
  );
  const descArea = el("textarea", {
    class: "q-textarea min-h-150",
    value: project.data.description || "",
    placeholder: "Video description, links, credits...",
    "aria-label": "Video description",
    onInput: (e) => {
      project.data.description = e.target.value;
      const len = countChars(e.target.value);
      descBadge.textContent = `${len}/${DESC_MAX_CHARS}`;
      descBadge.classList.toggle("signal", len > DESC_MAX_CHARS);
      ctx.scheduleSave();
    },
  });

  const metaCard = el("section", { class: "q-card" }, [
    el("div", { class: "q-card-head" }, [
      el("div", { class: "q-card-head-left" }, [
        createIcon("edit", 14),
        el("span", { class: "q-card-title" }, "METADATA"),
      ]),
      titleBadge,
    ]),
    el("div", { class: "q-card-body" }, [
      titleInput,
      el("div", { class: "q-row-flex justify-between flex-wrap" }, [
        visSeg,
        descBadge,
      ]),
      descArea,
    ]),
  ]);

  // 3. Timestamped Chapters Builder Card
  const chapCheck = validateChapters(project.data.chapters);
  const chapBadge = el(
    "span",
    { class: `q-badge${chapCheck.valid ? "" : " signal"}` },
    chapCheck.valid ? `${project.data.chapters.length}` : chapCheck.error
  );

  const chTimeInput = el("input", {
    type: "text",
    class: "q-input mono ch-time-input",
    placeholder: project.data.chapters.length === 0 ? "00:00" : "01:30",
    "aria-label": "Chapter timestamp",
  });
  const chTitleInput = el("input", {
    type: "text",
    class: "q-input",
    placeholder: "Chapter title...",
    "aria-label": "Chapter title",
  });
  const addChapter = () => {
    const time = chTimeInput.value.trim() || (project.data.chapters.length === 0 ? "00:00" : "");
    const title = chTitleInput.value.trim();
    if (!time || !title) return;
    project.data.chapters.push({ id: uid("ch"), time, title });
    chTimeInput.value = "";
    chTitleInput.value = "";
    ctx.saveAndRender();
  };
  chTitleInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addChapter();
    }
  });

  const chapList = el(
    "div",
    { class: "q-list-col" },
    project.data.chapters.map((ch) =>
      el("div", { class: "q-item-row" }, [
        el("span", { class: "q-badge active" }, ch.time),
        el("span", { class: "truncate flex-1" }, ch.title),
        iconBtn("trash", "Remove chapter", () => {
          project.data.chapters = project.data.chapters.filter((x) => x.id !== ch.id);
          ctx.saveAndRender();
        }, { size: 13, danger: true }),
      ])
    )
  );

  const chapCard = el("section", { class: "q-card" }, [
    el("div", { class: "q-card-head" }, [
      el("div", { class: "q-card-head-left" }, [
        createIcon("chapter", 14),
        el("span", { class: "q-card-title" }, "CHAPTERS"),
      ]),
      el("div", { class: "q-row-flex w-auto" }, [
        chapBadge,
        iconBtn("copy", "Copy chapters", () => {
          copyText(formatChaptersForYoutube(project.data.chapters), "Chapters copied");
        }, { size: 13 }),
      ]),
    ]),
    el("div", { class: "q-card-body" }, [
      el("div", { class: "q-row-flex" }, [
        chTimeInput,
        chTitleInput,
        iconBtn("plus", "Add chapter", addChapter, { bordered: true, size: 14 }),
      ]),
      chapList,
    ]),
  ]);

  // 4. Tags Budget Card (0/500)
  const tagChars = countTagsChars(project.data.tags);
  const tagPct = Math.min(100, Math.round((tagChars / TAGS_MAX_CHARS) * 100));
  const tagInput = el("input", {
    type: "text",
    class: "q-input",
    placeholder: "Tag (Enter or comma)...",
    "aria-label": "Add YouTube tag",
  });
  const addTag = () => {
    const raw = tagInput.value
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (raw.length === 0) return;
    for (const t of raw) {
      if (!project.data.tags.includes(t)) {
        project.data.tags.push(t);
      }
    }
    tagInput.value = "";
    ctx.saveAndRender();
  };
  tagInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      addTag();
    }
  });

  const tagCard = el("section", { class: "q-card" }, [
    el("div", { class: "q-card-head" }, [
      el("div", { class: "q-card-head-left" }, [
        createIcon("tag", 14),
        el("span", { class: "q-card-title" }, "TAGS"),
      ]),
      el(
        "span",
        { class: `q-badge${tagChars > TAGS_MAX_CHARS ? " signal" : ""}` },
        `${tagChars}/${TAGS_MAX_CHARS}`
      ),
    ]),
    el("div", { class: "q-card-body" }, [
      svgProgressBar([{ kind: tagChars > TAGS_MAX_CHARS ? "crit" : "thumb", pct: tagPct }], true, tagPct),
      el("div", { class: "q-row-flex" }, [
        tagInput,
        iconBtn("plus", "Add tag", addTag, { bordered: true, size: 14 }),
      ]),
      el(
        "div",
        { class: "tag-wrap" },
        project.data.tags.map((t) =>
          el("span", { class: "tag-chip" }, [
            el("span", { class: "tag-chip-text" }, t),
            el(
              "button",
              {
                type: "button",
                class: "tag-chip-x",
                title: `Remove ${t}`,
                "aria-label": `Remove ${t}`,
                onClick: () => {
                  project.data.tags = project.data.tags.filter((x) => x !== t);
                  ctx.saveAndRender();
                },
              },
              createIcon("close", 11)
            ),
          ])
        )
      ),
    ]),
  ]);

  // 5. Reference Links Card
  const refLabel = el("input", {
    type: "text",
    class: "q-input",
    placeholder: "Label",
    "aria-label": "Reference label",
  });
  const refUrl = el("input", {
    type: "url",
    class: "q-input mono",
    placeholder: "https://...",
    "aria-label": "Reference URL",
  });
  const addRef = () => {
    const check = validateExternalUrl(refUrl.value);
    if (!check.valid) {
      showToast("alert", check.error, "signal");
      return;
    }
    project.data.references.push({
      id: uid("rf"),
      label: refLabel.value.trim() || check.url,
      url: check.url,
    });
    refLabel.value = "";
    refUrl.value = "";
    ctx.saveAndRender();
  };

  const refCard = el("section", { class: "q-card" }, [
    el("div", { class: "q-card-head" }, [
      el("div", { class: "q-card-head-left" }, [
        createIcon("link", 14),
        el("span", { class: "q-card-title" }, "REFS"),
      ]),
      el("span", { class: "q-badge" }, String(project.data.references.length)),
    ]),
    el("div", { class: "q-card-body" }, [
      el("div", { class: "q-row-flex" }, [refLabel, refUrl, iconBtn("plus", "Add reference", addRef, { bordered: true, size: 14 })]),
      el(
        "div",
        { class: "q-list-col" },
        project.data.references.map((rf) =>
          el("div", { class: "q-item-row" }, [
            createIcon("external", 13),
            el(
              "a",
              {
                href: rf.url,
                target: "_blank",
                rel: "noopener noreferrer",
                class: "truncate flex-1",
                title: rf.url,
              },
              rf.label
            ),
            iconBtn("trash", "Remove link", () => {
              project.data.references = project.data.references.filter((x) => x.id !== rf.id);
              ctx.saveAndRender();
            }, { size: 13, danger: true }),
          ])
        )
      ),
    ]),
  ]);

  container.appendChild(copyBar);
  container.appendChild(
    el("div", { class: "q-grid-data" }, [
      el("div", { class: "q-list-col gap-sp3" }, [metaCard, refCard]),
      el("div", { class: "q-list-col gap-sp3" }, [chapCard, tagCard]),
    ])
  );
}
