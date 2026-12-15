const options = document.getElementById("options");
const episode = document.getElementById("episode");
const manual = document.getElementById("manual");
const confirm = document.getElementById("confirm");
const status = document.getElementById("status");

iina.onMessage("choices", ({ entries, message, allowMovies, resetMovies }) => {
  movieSearch.hidden = !allowMovies;
  movieLink.hidden = !allowMovies;
  if (!allowMovies || resetMovies) {
    movieSearch.reset();
    movieLink.reset();
    movieLinkConfirm.disabled = false;
    movieStatus.textContent = "";
    movieSelect.hidden = true;
  }
  document.getElementById("heading").textContent = allowMovies ? "Match Stremio Playback" : "Choose Stremio Episode";
  episode.replaceChildren(new Option("Choose an episode", ""));
  for (const entry of entries) episode.add(new Option(entry.label, entry.id));
  options.hidden = entries.length === 0;
  manual.value = "";
  confirm.disabled = false;
  status.textContent = message;
});
iina.onMessage("error", message => {
  status.textContent = message;
  confirm.disabled = false;
  movieConfirm.disabled = false;
  movieLinkConfirm.disabled = false;
});
document.getElementById("form").addEventListener("submit", event => {
  event.preventDefault();
  if (!manual.value.trim() && !episode.value) {
    status.textContent = "Choose an episode or enter its title and number.";
    return;
  }
  confirm.disabled = true;
  status.textContent = "Verifying the episode…";
  iina.postMessage("confirm", { id: episode.value, manual: manual.value.trim() });
});
document.getElementById("skip").addEventListener("click", () => iina.postMessage("skip"));
const movieSearch = document.getElementById("movie-search");
const movieSelect = document.getElementById("movie-select");
const movieResult = document.getElementById("movie-result");
const movieStatus = document.getElementById("movie-status");
const movieConfirm = document.getElementById("movie-confirm");
movieSearch.addEventListener("submit", event => {
  event.preventDefault();
  const query = document.getElementById("movie-query").value.trim();
  if (query.length < 2) return;
  movieSelect.hidden = true;
  movieStatus.textContent = "Searching Stremio…";
  iina.postMessage("search-movies", { query });
});
iina.onMessage("movies", ({ entries, error }) => {
  movieResult.replaceChildren(new Option("Choose a movie", ""));
  for (const entry of entries) movieResult.add(new Option(entry.label, entry.id));
  movieStatus.textContent = error || (entries.length ? "" : "No movies found. Try another title.");
  movieConfirm.disabled = false;
  movieSelect.hidden = !entries.length;
});
movieSelect.addEventListener("submit", event => {
  event.preventDefault();
  if (!movieResult.value) return;
  movieConfirm.disabled = true;
  iina.postMessage("confirm", { id: movieResult.value, movie: true });
});
const movieLink = document.getElementById("movie-link");
const movieLinkConfirm = document.getElementById("movie-link-confirm");
movieLink.addEventListener("submit", event => {
  event.preventDefault();
  const value = document.getElementById("movie-link-value").value.trim();
  if (!value) return;
  movieLinkConfirm.disabled = true;
  status.textContent = "Verifying the movie…";
  iina.postMessage("confirm", { movieLink: value });
});
iina.postMessage("ready");
