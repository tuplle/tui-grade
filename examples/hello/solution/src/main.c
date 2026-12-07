#include <stdio.h>
#include <string.h>

int main(int argc, char **argv) {
    if (argc == 2 && strcmp(argv[1], "--help") == 0) {
        puts("usage: hello [NAME]");
        return 0;
    }
    if (argc > 2) {
        fputs("hello: too many arguments\n", stderr);
        return 2;
    }
    printf("Hello, %s!\n", argc == 2 ? argv[1] : "world");
    return 0;
}
