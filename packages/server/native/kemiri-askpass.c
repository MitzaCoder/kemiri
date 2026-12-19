// macOS only. Install root-owned, *not* setuid. No arguments or environment are interpreted.
#include <sys/ptrace.h>
#include <sys/resource.h>
#include <sys/socket.h>
#include <string.h>
#include <unistd.h>

int main(void) {
    struct rlimit zero = {0, 0};
    struct sockaddr_storage peer;
    socklen_t len = sizeof peer;
    if (setrlimit(RLIMIT_CORE, &zero) || ptrace(PT_DENY_ATTACH, 0, NULL, 0) ||
        getpeername(0, (struct sockaddr *)&peer, &len) || peer.ss_family != AF_UNIX || write(0, "?", 1) != 1)
        return 1;
    char password[256];
    int failure = 1;
    for (int i = 0; i < 255 && read(0, password + i, 1) == 1; ++i) {
        if (password[i] == '\n') {
            failure = !i || write(1, password, i + 1) != i + 1;
            break;
        }
    }
    memset_s(password, sizeof password, 0, sizeof password);
    return failure;
}
