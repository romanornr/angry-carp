# How READMEs hold a first-time reader

Researched 2026-09-27 for the README restructure. Sources were checked on that date. Claims that could not be verified at the source are listed separately and not relied on.

## Findings

- **Readers ask three questions in order: what is this, does it work, can I try it.** [Standard Readme](https://github.com/RichardLitt/standard-readme) puts a short description and background before install and usage. [GitHub's README documentation](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-readmes) describes the README as the starting point that tells people why a project is useful and how to get started.
- **README structure correlates with popularity.** [Wang, Wang and Chen (2023)](https://petertsehsun.github.io/papers/jss_2023_readme.pdf), "Study the Correlation Between the readme File of GitHub Projects and Their Popularity" (University of Manitoba and Concordia University), found that the number of lists and how often the README is updated are the most important README factors separating popular from non-popular repositories, after controlling for topics and licence. This is a correlation, not proof that lists cause popularity.
- **Popular tools state what they are in one short, concrete line.** [trufflehog](https://github.com/trufflesecurity/trufflehog): "Find leaked credentials." [bat](https://github.com/sharkdp/bat): "A cat(1) clone with wings." Both show proof early. bat places a screenshot near the top.
- **The first screen stays plain.** A survey of ten developer and security tool READMEs (ripgrep, fzf, HTTPie, bat, Trivy, Nuclei, Gitleaks, CyberChef, trufflehog, uv) found a logo or heading, a one-line description and a few badges first. None put tables or collapsible sections on the first screen. Those come further down for readers who want depth. The survey was a quick read of each first screen, not a systematic measurement.

## Applied to Angry Carp

Before the restructure, a visitor read about 520 words over 76 lines before reaching "What it catches". The strongest hook, "The breach is real. The login page is fake.", sat in the fourth paragraph. The restructure moves the hook to the top, shows proof (what it catches, then a real example) before setup, and offers one recommended way to try it.

## Not relied on

Figures such as "visitors decide within 30 seconds", "40% abandonment" and "5x conversion" appeared in blog-style repositories and practitioner articles without traceable data. They are not used here. Art of README was cited by several sources, but its repository link returned 404 on the research date.
