# How changes reach the sites

Every site uses the same pipeline, kept in this repository. A site only holds three short files in `.github/workflows/`: `check.yml`, `deploy.yml` and `rollback.yml`.

1. **Pull request.** The site is built and tested. It can't be merged until the check passes.
2. **Merge into `main`.** The site is built and tested again, then published.
3. **Live check.** The pipeline waits for the new version to appear, then opens the home page, its scripts and styles, and the pages it links to.
4. **If the live site is broken,** the previous version goes back up by itself and an issue is opened.

If a build or a test fails, nothing is published and the site stays as it was.

## What is tested

| Test | Catches |
|:--|:--|
| Build | Dead links between pages, broken includes, syntax errors |
| Offline support (labs) | Updates that would never reach students who installed the site |
| Links | Missing pages, images, scripts and `#anchors` |
| Chrome, desktop and phone | Script crashes, missing files, empty pages, pages that scroll sideways on a phone |

They can't tell whether a pin number or an explanation is right. Someone still has to read the change.

## When something goes wrong

| What you see | What to do |
|:--|:--|
| A pull request has a red check | Open the check's log. Each problem is listed with its page. Push a fix to the same branch |
| The site is wrong, but no check noticed | On the site's repository: **Actions > Roll back > Run workflow**. Then revert the change with the **Revert** button on its pull request |
| An issue says **Deploy rolled back** | The site is fine again, but `main` still has the bad change. Revert it or fix it |
| An issue says **could not be rolled back** | Revert the last pull request now |
| An issue says **Deploy did not appear** | Check [GitHub's status](https://www.githubstatus.com), then run the deploy again |

A rollback publishes the exact files that were live before; it doesn't build anything. They are kept for 90 days. A rollback lasts until the next deploy, so fix `main` as well.

Rolling back works from the second deploy made with this pipeline: the first has nothing before it.

## Changing the pipeline

Sites use the version tagged `v1`, so a change here reaches them only when the tag moves. After merging a change into `main`:

```sh
git switch main && git pull
git tag -f v1 && git push -f origin v1
```

To undo it, move `v1` back to the earlier commit the same way.

## Merge rules

`scripts/protect.sh` shows the merge rules for each repository, and `scripts/protect.sh --apply` sets them. They apply to contributors: organization owners can merge past a failing check, or push straight to `main`. Once there is a second maintainer, run it with `APPROVALS=1`, so that every change is read by someone else.
