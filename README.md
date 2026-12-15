# Stremio Watch Sync for IINA

Save and resume Stremio progress for movies, TV, and anime played in IINA on macOS. Finished episodes are marked watched individually. The plugin runs inside IINA without a Python daemon or LaunchAgent.

## Install from GitHub

1. In IINA, open **Settings → Plugins → Get Plugins → Install from GitHub**.
2. Enter `https://github.com/perchuk123/stremio-sync-iina`.
3. Choose **Plugin → Stremio Watch Sync → Stremio Account** and sign in to Stremio.
4. Copy a stream link from Stremio and choose **Open Copied Stream** in the plugin menu.

You can also download the `.iinaplgz` installer from [GitHub Releases](https://github.com/perchuk123/stremio-sync-iina/releases/latest).

## Episode verification

The plugin verifies a series episode against Cinemeta before writing progress. If the match is uncertain, IINA offers a picker with likely episodes. You can also enter a title such as `Blue Box S02E03` or an IMDb-based Stremio video ID such as `tt32639706:2:3`. Choose **Skip Sync** to keep the playback position in IINA only. Use **Plugin → Stremio Watch Sync → Match Stremio Playback** to open the picker manually. For a movie, paste its Stremio details link or IMDb ID into **Stremio movie link or IMDb ID** for an exact match. If you only know the title, use **Search Movies**, choose the correct release by year, and select **Confirm Movie**.

A launcher that has both the verified movie ID and a stream URL can append `#stremio-id=tt1234567` to a stream URL with no existing fragment. The plugin tries this ID before filename and title matching. A standard copied stream URL carries no extra ID unless the launcher supplies it.

## Watching downloaded episodes offline

Sign in to the plugin before going offline. Open the downloaded video in IINA. The plugin checkpoints progress during playback and saves it on pause and close. After reconnecting, open IINA if you quit it. The plugin retries in the background while IINA runs.

Keep the show name and season/episode number in the filename for automatic verification. If the episode can't be verified automatically, use **Plugin → Stremio Watch Sync → Review Offline Progress** to confirm it. Newer Stremio bookmarks are preserved. Signing out clears queued progress for that account.

## Updates

IINA can check GitHub for newer versions and prompt you to install them. If you installed version 1.1.1 or earlier, install version 1.1.2 once to receive future update checks.

Resume requires a seekable stream and an identifiable title or episode. Tested with IINA 1.5.2.
