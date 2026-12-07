#include <ctype.h>
#include <stdio.h>

int main(int argc, char **argv) {
    if (argc != 2) {
        fputs("usage: wordcount FILE\n", stderr);
        return 1;
    }
    FILE *file = fopen(argv[1], "r");
    if (file == NULL) {
        fprintf(stderr, "wordcount: cannot open %s\n", argv[1]);
        return 1;
    }
    int lines = 0, words = 0, in_word = 0, c;
    while ((c = fgetc(file)) != EOF) {
        if (c == '\n') {
            lines++;
        }
        if (isspace(c)) {
            in_word = 0;
        } else if (!in_word) {
            in_word = 1;
            words++;
        }
    }
    fclose(file);
    printf("%d %d\n", lines, words);
    return 0;
}
