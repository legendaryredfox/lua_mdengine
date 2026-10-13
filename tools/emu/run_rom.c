/* Headless Mega Drive runner for tests: loads a ROM in a libretro Genesis Plus
 * GX core, runs N frames, prints values read from 68k work RAM.
 *   run_rom <core.so> <rom.bin> <frames> <addr>:<s16|u8> ...
 * RUN_ROM_HOLD=<mask> holds libretro joypad ids on port 0 (bit 7 = RIGHT),
 * starting at frame RUN_ROM_HOLD_FROM (default 0).
 * addr is a 68k address (0xFF0000..0xFFFFFF), as listed in symbol.txt (the low
 * 24 bits). Output: one decimal value per line. Not shipped with the plugin.
 * The core is built separately (Genesis Plus GX is non commercial licensed, so
 * it is never copied into this repository). */
#include <dlfcn.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define RETRO_ENVIRONMENT_GET_CAN_DUPE 3
#define RETRO_ENVIRONMENT_SET_PIXEL_FORMAT 10
#define RETRO_ENVIRONMENT_GET_LOG_INTERFACE 27
#define RETRO_MEMORY_SYSTEM_RAM 2

struct retro_game_info { const char *path; const void *data; size_t size; const char *meta; };
struct retro_system_info { const char *name, *version, *exts; int need_fullpath, block_extract; };

/* Core log lines go to stderr prefixed with [core] when RUN_ROM_VERBOSE is
 * set. Genesis Plus GX does not implement the KMod/KDebug port that SGDK's
 * kprintf (and so log()) writes to, so log() output cannot be captured here. */
#include <stdarg.h>
static void log_cb(int level, const char *fmt, ...) {
  (void)level;
  if (!getenv("RUN_ROM_VERBOSE")) return;
  va_list ap;
  fputs("[core] ", stderr);
  va_start(ap, fmt);
  vfprintf(stderr, fmt, ap);
  va_end(ap);
}
struct retro_log_callback { void (*log)(int, const char *, ...); };

static int env_cb(unsigned cmd, void *data) {
  if (cmd == RETRO_ENVIRONMENT_GET_LOG_INTERFACE) { ((struct retro_log_callback *)data)->log = log_cb; return 1; }
  if (cmd == RETRO_ENVIRONMENT_GET_CAN_DUPE) { *(int *)data = 1; return 1; }
  if (cmd == RETRO_ENVIRONMENT_SET_PIXEL_FORMAT) return 1;
  return 0;
}
static void video_cb(const void *d, unsigned w, unsigned h, size_t p) { (void)d; (void)w; (void)h; (void)p; }
static size_t audio_batch_cb(const int16_t *d, size_t f) { (void)d; return f; }
static void audio_cb(int16_t l, int16_t r) { (void)l; (void)r; }
static void poll_cb(void) {}
/* RUN_ROM_HOLD: bitmask of libretro joypad ids held on port 0 (RIGHT = 7). */
static unsigned hold_mask;
static int hold_from, current_frame;
static int16_t input_cb(unsigned port, unsigned device, unsigned index, unsigned id) {
  (void)index;
  return (port == 0 && device == 1 && id < 16 && current_frame >= hold_from && ((hold_mask >> id) & 1)) ? 1 : 0;
}

#define SYM(name) do { *(void **)&name = dlsym(h, #name); if (!name) { fprintf(stderr, "missing %s\n", #name); return 2; } } while (0)

int main(int argc, char **argv) {
  if (argc < 4) { fprintf(stderr, "usage: run_rom core.so rom.bin frames [addr:s16|u8 ...]\n"); return 2; }
  void *h = dlopen(argv[1], RTLD_NOW);
  if (!h) { fprintf(stderr, "dlopen: %s\n", dlerror()); return 2; }
  void (*retro_init)(void), (*retro_run)(void), (*retro_set_environment)(void *), (*retro_set_video_refresh)(void *),
      (*retro_set_audio_sample)(void *), (*retro_set_audio_sample_batch)(void *), (*retro_set_input_poll)(void *),
      (*retro_set_input_state)(void *);
  int (*retro_load_game)(const struct retro_game_info *);
  void *(*retro_get_memory_data)(unsigned);
  size_t (*retro_get_memory_size)(unsigned);
  SYM(retro_init); SYM(retro_run); SYM(retro_set_environment); SYM(retro_set_video_refresh);
  SYM(retro_set_audio_sample); SYM(retro_set_audio_sample_batch); SYM(retro_set_input_poll);
  SYM(retro_set_input_state); SYM(retro_load_game); SYM(retro_get_memory_data); SYM(retro_get_memory_size);

  FILE *f = fopen(argv[2], "rb");
  if (!f) { perror(argv[2]); return 2; }
  fseek(f, 0, SEEK_END); long n = ftell(f); fseek(f, 0, SEEK_SET);
  void *rom = malloc(n);
  if (fread(rom, 1, n, f) != (size_t)n) { fprintf(stderr, "short read\n"); return 2; }
  fclose(f);

  if (getenv("RUN_ROM_HOLD_FROM")) hold_from = atoi(getenv("RUN_ROM_HOLD_FROM"));
  if (getenv("RUN_ROM_HOLD")) hold_mask = (unsigned)strtoul(getenv("RUN_ROM_HOLD"), NULL, 0);
  retro_set_environment(env_cb); retro_set_video_refresh(video_cb); retro_set_audio_sample(audio_cb);
  retro_set_audio_sample_batch(audio_batch_cb); retro_set_input_poll(poll_cb); retro_set_input_state(input_cb);
  retro_init();
  struct retro_game_info gi = { argv[2], rom, (size_t)n, NULL };
  if (!retro_load_game(&gi)) { fprintf(stderr, "retro_load_game failed\n"); return 1; }

  int frames = atoi(argv[3]);
  for (int i = 0; i < frames; i++) { current_frame = i; retro_run(); }

  uint8_t *ram = retro_get_memory_data(RETRO_MEMORY_SYSTEM_RAM);
  size_t size = retro_get_memory_size(RETRO_MEMORY_SYSTEM_RAM);
  if (!ram || size < 0x10000) { fprintf(stderr, "no system RAM\n"); return 1; }
  for (int i = 4; i < argc; i++) {
    char kind[8] = "";
    unsigned long addr = strtoul(argv[i], NULL, 16);
    char *colon = strchr(argv[i], ':');
    if (colon) strncpy(kind, colon + 1, sizeof kind - 1);
    unsigned off = addr & 0xFFFF;
    /* GPGX keeps work RAM 16-bit-word swapped on little endian hosts */
    if (!strcmp(kind, "u8")) printf("%u\n", ram[off ^ 1]);
    else printf("%d\n", (int)*(int16_t *)(ram + (off & ~1u)));
  }
  return 0;
}
