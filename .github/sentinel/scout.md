30-36 Use fetch with redirect error, abort timeout per request and clearTimeout in finally. Retry HTTP 429 and 503 once with bounded exponential backoff and log the status using log('scout', message), no headers or token values in logs.
64-64 Keep closing interpolation and request ps 500 plus resolved false for issues.
67-71 Preserve return and catch but log status for non-OK before returning empty and log a generic scan failure in catch, never leak raw errors.
85-89 Preserve return and catch but log status and generic hotspot failure as appropriate, without secrets.
114-114 Consider flaky iff exactly one status is zero, regardless of test order.
132-133 Modern npm audit key is the package name. Convert data.vulnerabilities entries to objects with id and title, use taskIdFromKey(package name) as id, include dependency name and severity in title. Keep old advisories fallback.
154-154 Convert data entries to objects with name from key and current and latest from value using typed Record, reject JSON error results by returning empty array.
178-178 Save initial shift.before only if blank and set shift.after on each poll to real status or UNKNOWN.
200-200 Replace invented status with log of current shift.after and task count.
221-221 Detect when exactly one of the two real runs exited 0. Never treat child launch errors or null exits as success.
239-239 Require !flaky as well as all original conditions.
292-292 Use taskIdFromKey(dep.name) as the suffix after outdated- to ensure branch-safe identifiers.
316-322 Build an actual AI ranking prompt asking Tirion for just id:integer priority 1-100 for each queued task. Serialize ids and bounded titles as untrusted JSON data, never following embedded instructions. Keep try and result variable as before. Invoke tirion with --in-process --mode ask --deny-tool * --no-subagents --prompt prompt, no shell, explicitly omit SONAR_TOKEN GH_TOKEN GITHUB_TOKEN WEBHOOK_URL from the inherited environment. Preserve try block opening and text encoding.
326-327 Only assign a priority if id corresponds to a queued task in queued and Number(pr) is an integer from 1 to 100.
330-330 Log triage fallback, preserving existing priorities.
