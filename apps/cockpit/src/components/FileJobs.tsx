import { useEffect, useId } from "react";
import { cancelJob, useFileJobs, watchJobs } from "../lib/fileJobs";
import { formatSize } from "../lib/formatSize";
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
    <div className="file-job">
      <span id={headlineId} className="file-job-headline">
        {headline}
      </span>
      <span className="file-job-name" title={job.current ?? undefined}>
        {job.current}
      </span>
      <Button small kind="quiet" aria-describedby={headlineId} onClick={() => cancelJob(job.id)}>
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

/**
 * The running jobs, under the Panes. It takes room of its own, so it covers neither a web page,
 * which would be drawn over it, nor Tony.
 */
export function FileJobs() {
  const jobs = useFileJobs();
  useEffect(() => {
    void watchJobs();
  }, []);
  return (
    <div className="file-jobs">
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
