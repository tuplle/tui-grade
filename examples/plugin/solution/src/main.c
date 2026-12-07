#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* counter add N: adds N to the number in count.txt.  counter show: prints it. */
static int read_count(void) {
    int n = 0;
    FILE *file = fopen("count.txt", "r");
    if (file != NULL) {
        if (fscanf(file, "%d", &n) != 1) {
            n = 0;
        }
        fclose(file);
    }
    return n;
}

int main(int argc, char **argv) {
    if (argc == 2 && strcmp(argv[1], "show") == 0) {
        printf("%d\n", read_count());
        return 0;
    }
    if (argc == 3 && strcmp(argv[1], "add") == 0) {
        char *end;
        long n = strtol(argv[2], &end, 10);
        if (*end != '\0') {
            fputs("counter: invalid number\n", stderr);
            return 1;
        }
        long total = read_count() + n; /* read before the file is opened for writing: that empties it */
        FILE *file = fopen("count.txt", "w");
        if (file == NULL) {
            return 1;
        }
        fprintf(file, "%ld\n", total);
        fclose(file);
        return 0;
    }
    fputs("usage: counter add N | counter show\n", stderr);
    return 1;
}
