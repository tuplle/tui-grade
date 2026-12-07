#include <stdio.h>
#include <string.h>

int main(void) {
    char line[100], op[20];
    int a, b;
    for (;;) {
        printf("> ");
        fflush(stdout);
        if (fgets(line, sizeof line, stdin) == NULL || strncmp(line, "quit", 4) == 0) {
            return 0;
        }
        int n = sscanf(line, "%19s %d %d", op, &a, &b);
        if (n == 3 && strcmp(op, "add") == 0) {
            printf("%d\n", a + b);
        } else if (n == 3 && strcmp(op, "mul") == 0) {
            printf("%d\n", a * b);
        } else {
            puts("error: unknown command");
        }
    }
}
