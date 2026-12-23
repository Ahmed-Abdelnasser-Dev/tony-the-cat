import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { cancelJob, useFileJobs, watchJobs } from "../lib/fileJobs";
import { formatSize } from "../lib/formatSize";
import { layPages, pagesCanGoUnder } from "../lib/pageLayer";
import type { FileJobEvent } from "../types";
import { Button } from "./ui";
import "./fileJobs.css";

const DOING = { copy: "Copying", move: "Moving", trash: "Moving to Trash" };

function JobCard({ job }: { job: FileJobEvent }) {
  const headlineId = useId();
  const headline = `${DOING[job.kind]} ${Math.min(job.items_done + 1, job.items_total)} of ${job.items_total}`;
  const [done, total] = job.bytes_total
    ? [job.bytes_done, job.bytes_total]
    : [job.items_done, job.items_total];
  const percent = total ? Math.min(100, Math.floor((done / total) * 100)) : 0;
  return (
    <div className="file-job" data-page-card="true">
      <span id={headlineId} className="file-job-headline">
        {headline}
      </span>
      <span className="file-job-name" title={job.current ?? undefined}>
        {job.current}
      </span>
      <Button
        small
        kind="quiet"
        aria-describedby={headlineId}
        // The keyboard stays where it is, a terminal for one.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => cancelJob(job.id)}
      >
        Cancel
      </Button>
      <div
        role="progressbar"
        aria-labelledby={headlineId}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="ui-meter"
      >
        <div style={{ width: `${percent}%` }} />
      </div>
      {job.bytes_total > 0 && (
        <span className="file-job-bytes">
          {formatSize(job.bytes_done)} / {formatSize(job.bytes_total)}
        </span>
      )}
    </div>
  );
}

/** Whether a web page that cannot go under the interface reaches to where the cards float. */
function pageInTheWay(cards: HTMLElement): boolean {
  if (pagesCanGoUnder()) return false;
  // With room to spare below, so that the row the cards then take does not move the page out of
  // the answer again.
  const left = window.innerWidth - cards.offsetWidth - 16;
  const top = window.innerHeight - cards.offsetHeight - 32;
  return [...document.querySelectorAll(".browser-page[data-inset]")].some((page) => {
    const { right, bottom } = page.getBoundingClientRect();
    return right > left && bottom > top;
  });
}

/**
 * The running jobs, floating bottom right over the Panes, beside Tony. Where a web page would be
 * drawn over them they take a row of their own.
 */
export function FileJobs() {
  const jobs = useFileJobs();
  useEffect(() => {
    void watchJobs();
  }, []);
  const ref = useRef<HTMLDivElement>(null);
  const [docked, setDocked] = useState(false);
  useLayoutEffect(() => {
    setDocked(jobs.length > 0 && pageInTheWay(ref.current!));
    layPages();
  }, [jobs, docked]);
  return (
    <div ref={ref} className="file-jobs" data-docked={docked || undefined}>
      {/* Each job is said once, when its card appears; the counts are not. */}
      <div className="sr-only" aria-live="polite">
        {jobs.map((job) => (
          <p key={job.id}>
            {DOING[job.kind]} {job.items_total} {job.items_total === 1 ? "item" : "items"}
          </p>
        ))}
      </div>
      {jobs.map((job) => (
        <JobCard key={job.id} job={job} />
      ))}
    </div>
  );
}
