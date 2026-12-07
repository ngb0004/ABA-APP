import { existsSync } from "node:fs";
import path from "node:path";
import type { Metadata } from "next";
import { requirePageCtx } from "@/lib/server/page-session";
import { TUTORIAL_GROUPS, TUTORIALS } from "../../../tutorials/manifest";

export const metadata: Metadata = { title: "Help" };

/** Recorded videos live in public/help/videos (tutorials/record.ts); a section without one says so. */
function recorded(key: string): boolean {
  const dir = path.join(process.cwd(), "public", "help", "videos");
  return ["mp4", "vtt"].every((ext) => existsSync(path.join(dir, `${key}.${ext}`)));
}

export default async function HelpPage() {
  await requirePageCtx();
  return (
    <>
      <h1>Help</h1>
      <p className="page-sub">
        Short how-to videos, one for each part of the app. They use fictional clients only. Captions are on by
        default; use the player&apos;s CC button to turn them off.
      </p>
      <nav aria-label="Videos on this page" className="panel">
        <h2>Videos</h2>
        <ul>
          {TUTORIALS.map((t) => (
            <li key={t.key}>
              <a href={`#${t.key}`}>{t.title}</a>
            </li>
          ))}
        </ul>
      </nav>
      {TUTORIAL_GROUPS.map((group) => (
        <section key={group} aria-labelledby={`group-${group.replace(/\W+/g, "-").toLowerCase()}`}>
          <h2 id={`group-${group.replace(/\W+/g, "-").toLowerCase()}`}>{group}</h2>
          <div className="help-list">
            {TUTORIALS.filter((t) => t.group === group).map((t) => (
              <article key={t.key} id={t.key} className="panel help-video" aria-labelledby={`${t.key}-title`}>
                <h3 id={`${t.key}-title`}>{t.title}</h3>
                <p className="muted">{t.summary}</p>
                {recorded(t.key) ? (
                  <video
                    controls
                    preload="none"
                    poster={`/help/videos/${t.key}.jpg`}
                    aria-label={`How-to video: ${t.title}`}
                    data-testid={`video-${t.key}`}
                  >
                    <source src={`/help/videos/${t.key}.mp4`} type="video/mp4" />
                    <track
                      kind="captions"
                      src={`/help/videos/${t.key}.vtt`}
                      srcLang="en"
                      label="English"
                      default
                    />
                    Your browser cannot play this video.
                  </video>
                ) : (
                  <div className="video-soon" role="note" data-testid={`video-soon-${t.key}`}>
                    Video coming soon
                  </div>
                )}
              </article>
            ))}
          </div>
        </section>
      ))}
    </>
  );
}
