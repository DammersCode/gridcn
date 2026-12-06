"use client";

import { useEffect, useState, type ReactNode } from "react";
import { GitHubStars } from "@/components/github-stars";

type GitHubStarsLiveProps = {
  /** GitHub repository in `owner/repo` format. */
  repo: string;
};

/** Client-side star-count fetch (public REST API, no auth/CSP concerns) wrapping {@link GitHubStars}. */
export function GitHubStarsLive({ repo }: GitHubStarsLiveProps): ReactNode {
  const [stargazersCount, setStargazersCount] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`https://api.github.com/repos/${repo}`, { headers: { Accept: "application/vnd.github+json" } })
      .then((res): Promise<unknown> | null => (res.ok ? res.json() : null))
      .then((data) => {
        const count = typeof data === "object" && data !== null && "stargazers_count" in data ? data.stargazers_count : null;
        if (!cancelled && typeof count === "number") setStargazersCount(count);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [repo]);

  if (stargazersCount === null) return null;
  return <GitHubStars repo={repo} stargazersCount={stargazersCount} />;
}
