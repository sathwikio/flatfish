#define _POSIX_C_SOURCE 200809L
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>
#include "cactus.h"

#ifndef INPUT
#define INPUT "/mnt/input/"
#endif
#define STORAGE "/data/cactus-workspace"
#define MAX_BYTES (64 * 1024 * 1024)
#define CAPACITY (16 * 1024 * 1024)

static double ms(void) {
    struct timespec now;
    if (clock_gettime(CLOCK_MONOTONIC, &now)) exit(2);
    return 1000.0 * now.tv_sec + now.tv_nsec / 1000000.0;
}

static void *read_input(const char *path, size_t *length) {
    FILE *file = fopen(path, "rb");
    if (!file || fseek(file, 0, SEEK_END)) exit(2);
    long size = ftell(file);
    if (size < 0 || size > MAX_BYTES || fseek(file, 0, SEEK_SET)) exit(2);
    void *buffer = calloc((size_t) size + 1, 1);
    if (!buffer || fread(buffer, 1, (size_t) size, file) != (size_t) size) exit(2);
    fclose(file);
    *length = (size_t) size;
    return buffer;
}

static int valid_name(const char *name) {
    if (!name || !*name || *name == '.' || strlen(name) > 120) return 0;
    return strspn(name, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-") == strlen(name);
}

static int stored_file(const char *action, const char *name) {
    if (!valid_name(name)) return 2;
    if (mkdir(STORAGE, 0700) && errno != EEXIST) return 2;
    int dir = open(STORAGE, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
    if (dir < 0) return 2;
    int result = 2;
    if (!strcmp(action, "save")) {
        size_t size;
        unsigned char *bytes = read_input(INPUT "save", &size);
        int fd = openat(dir, name, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0600);
        if (fd >= 0) {
            size_t offset = 0;
            while (offset < size) {
                ssize_t written = write(fd, bytes + offset, size - offset);
                if (written <= 0) break;
                offset += (size_t) written;
            }
            int synced = offset == size && fsync(fd) == 0;
            int closed = close(fd);
            if (synced && !closed && !fsync(dir)) result = 0;
            else unlinkat(dir, name, 0);
        }
        free(bytes);
    } else {
        int fd = openat(dir, name, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
        if (fd >= 0) {
            struct stat info;
            if (!fstat(fd, &info) && S_ISREG(info.st_mode) && info.st_nlink == 1) {
                if (!strcmp(action, "metadata")) {
                    printf("{\"bytes\":%lld,\"modifiedUnix\":%lld}\n",
                           (long long) info.st_size, (long long) info.st_mtime);
                    result = 0;
                } else if (info.st_size >= 0 && info.st_size <= 1024 * 1024) {
                    char bytes[4096];
                    ssize_t count;
                    while ((count = read(fd, bytes, sizeof bytes)) > 0) {
                        if (fwrite(bytes, 1, (size_t) count, stdout) != (size_t) count) break;
                    }
                    if (!count) result = 0;
                }
            }
            close(fd);
        }
    }
    close(dir);
    return result;
}

static void reply(const char *body, double elapsed, int success) {
    size_t length = strlen(body);
    printf("%d %.3f %zu\n", success, elapsed, length);
    fwrite(body, 1, length, stdout);
    fflush(stdout);
}

int main(int argc, char **argv) {
    if (argc == 3 && (!strcmp(argv[1], "save") || !strcmp(argv[1], "read") || !strcmp(argv[1], "metadata")))
        return stored_file(argv[1], argv[2]);
    if (argc != 3 || strcmp(argv[1], "model")) return 2;
    int mask = atoi(argv[2]);
    size_t length;
    void *weights = read_input(INPUT "weights", &length);
    char *output = malloc(CAPACITY);
    if (!output) return 2;
    double start = ms();
    int status = cactus_load(weights, length);
    if (status < 0 || !(cactus_models() & mask)) {
        reply(status < 0 ? cactus_last_error() : "Wrong model type", ms() - start, 0);
        return 1;
    }
    reply("", ms() - start, 1);
    char command[64];
    while (fgets(command, sizeof command, stdin)) {
        int width, height;
        status = -1;
        start = ms();
        if (mask == CACTUS_VISION && sscanf(command, "ocr %d %d", &width, &height) == 2 &&
            width > 0 && height > 0 && width <= 4096 && height <= 4096) {
            void *pixels = read_input(INPUT "payload", &length);
            if (length != (size_t) width * height * 3) return 2;
            start = ms();
            status = cactus_describe(pixels, width, height, "{\"sections\":[\"text\"]}", "en", "", output, CAPACITY);
            free(pixels);
        } else if (mask == CACTUS_SPEECH && !strcmp(command, "transcribe\n")) {
            float *samples = read_input(INPUT "payload", &length);
            if (length % sizeof(float)) return 2;
            start = ms();
            status = cactus_transcribe(samples, (int) (length / sizeof(float)), NULL, NULL, 1, output, CAPACITY);
            free(samples);
        } else if (mask == CACTUS_TEXT && !strcmp(command, "propose\n")) {
            char *schema = read_input(INPUT "schema", &length);
            char *prompt = read_input(INPUT "payload", &length);
            start = ms();
            status = cactus_init("", schema, NULL);
            if (status >= 0) status = cactus_complete(prompt, NULL, 0, 256, output, CAPACITY);
            free(schema);
            free(prompt);
        } else {
            reply("Unsupported model operation", 0, 0);
            continue;
        }
        double elapsed = ms() - start;
        reply(status < 0 ? cactus_last_error() : output, elapsed, status >= 0);
        if (mask == CACTUS_TEXT) cactus_reset();
    }
    free(weights);
    free(output);
    return 0;
}
