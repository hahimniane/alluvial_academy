import 'package:alluwalacademyadmin/features/surah_podcast/services/surah_podcast_service.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('SurahPodcastService.podcastStoragePathToDelete', () {
    test('returns the file an uploaded item owns', () {
      expect(
        SurahPodcastService.podcastStoragePathToDelete(
            {'storagePath': 'surah_podcasts/abc_surah2.mp4'}),
        'surah_podcasts/abc_surah2.mp4',
      );
    });

    test('text items and empty paths have nothing to delete', () {
      expect(SurahPodcastService.podcastStoragePathToDelete({}), isNull);
      expect(
          SurahPodcastService.podcastStoragePathToDelete({'storagePath': ''}),
          isNull);
      expect(
          SurahPodcastService.podcastStoragePathToDelete({'storagePath': null}),
          isNull);
    });

    test('never names a file outside the podcast folder', () {
      for (final path in [
        'profile_pictures/x.png',
        'surah_podcasts/',
        'surah_podcasts/nested/x.mp3',
        'other/surah_podcasts/x.mp3',
      ]) {
        expect(
            SurahPodcastService.podcastStoragePathToDelete(
                {'storagePath': path}),
            isNull,
            reason: path);
      }
    });
  });
}
