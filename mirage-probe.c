#define _POSIX_C_SOURCE 200809L
#include <stdio.h>
#include <stdlib.h>
#include <time.h>
#include "cactus.h"

static double milliseconds(void) {
    struct timespec now;
    if (clock_gettime(CLOCK_MONOTONIC, &now) != 0) exit(2);
    return now.tv_sec * 1000.0 + now.tv_nsec / 1000000.0;
}

static unsigned char *read_file(const char *path, size_t limit, size_t *size) {
    FILE *file = fopen(path, "rb");
    if (!file || fseek(file, 0, SEEK_END) != 0) exit(2);
    long length = ftell(file);
    if (length <= 0 || (unsigned long) length > limit || fseek(file, 0, SEEK_SET) != 0) {
        fprintf(stderr, "Invalid input size: %s\n", path);
        exit(2);
    }
    *size = (size_t) length;
    unsigned char *bytes = malloc(*size);
    if (!bytes || fread(bytes, 1, *size, file) != *size) exit(2);
    fclose(file);
    return bytes;
}

static int dimension(const char *value) {
    char *end;
    long parsed = strtol(value, &end, 10);
    if (end == value || *end || parsed < 1 || parsed > 10000) return 0;
    return (int) parsed;
}

int main(int argc, char **argv) {
    if (argc < 5) {
        fprintf(stderr, "Usage: %s weights.cact width height page.rgb [page.rgb ...]\n", argv[0]);
        return 2;
    }
    int width = dimension(argv[2]);
    int height = dimension(argv[3]);
    if (!width || !height) return 2;
    const size_t pixel_bytes = (size_t) width * height * 3;

    size_t size;
    unsigned char *weights = read_file(argv[1], 64 * 1024 * 1024, &size);
    double started = milliseconds();
    if (cactus_load(weights, size) < 0 || !(cactus_models() & CACTUS_VISION)) {
        fprintf(stderr, "Mirage load failed: %s\n", cactus_last_error());
        return 1;
    }
    fprintf(stderr, "initialization_ms=%.3f model_bytes=%zu\n", milliseconds() - started, size);
    fflush(stderr);
    const int capacity = 16 * 1024 * 1024;
    char *output = malloc(capacity);
    if (!output) return 2;

    for (int page = 4; page < argc; ++page) {
        unsigned char *pixels = read_file(argv[page], pixel_bytes, &size);
        if (size != pixel_bytes) return 2;
        started = milliseconds();
        int status = cactus_describe(pixels, width, height, "{\"sections\":[\"text\"]}", "en", "", output, capacity);
        fprintf(stderr, "page=%d inference_ms=%.3f status=%d\n", page - 3, milliseconds() - started, status);
        if (status < 0) {
            fprintf(stderr, "Mirage inference failed: %s\n", cactus_last_error());
            return 1;
        }
        puts(output);
        fflush(stdout);
        free(pixels);
    }
    free(output);
    free(weights);
    return 0;
}
